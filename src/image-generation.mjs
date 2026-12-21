import { isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import * as pipeline from '@deepseek-ai/dsh-tools/pipeline'
import { CodexAuthError } from './auth.mjs'
import { GENERATE_IMAGE, maxReferences, missingImageReference,
  selectCodexImageReferences } from './image-references.mjs'

const imagesURL = 'https://chatgpt.com/backend-api/codex/images'
const imageLimit = 24 * 1024 * 1024
const encodedLimit = 4 * Math.ceil(imageLimit / 3)
const responseLimit = encodedLimit + 64 * 1024
const requestDeadline = 300_000
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const mediaTypes = ['image/png', 'image/jpeg', 'image/webp']

const failure = (code, message) => new HarnessError(message, code)
const invalidImage = () => failure('CODEX_IMAGE_INVALID', 'ChatGPT Codex returned an unusable image.')
const uncertain = () => failure('CODEX_IMAGE_UNCERTAIN', 'The connection ended before image generation could be confirmed. Check before requesting another image.')
const accountChanged = () => failure('MISSING_CREDENTIAL', 'Sign in to ChatGPT Codex in DSH Settings or retry with the current account.')
const turnLimit = () => failure('CODEX_IMAGE_TURN_LIMIT', 'Image request limit reached for this turn.')

function imageHttpFailure(status) {
  if (status === 401) return failure('CODEX_IMAGE_AUTH', 'ChatGPT Codex rejected the login for image generation. Check your sign-in.')
  if (status === 403) return failure('CODEX_IMAGE_PERMISSION', 'ChatGPT Codex did not allow this account to generate the requested image.')
  if (status === 402 || status === 429) return failure('CODEX_IMAGE_LIMIT', 'ChatGPT Codex image generation is limited. Check your remaining subscription usage.')
  if (status === 408 || status === 504) return uncertain()
  if (status >= 500) return failure('CODEX_IMAGE_UNAVAILABLE', 'ChatGPT Codex image generation is temporarily unavailable.')
  return failure('CODEX_IMAGE_REJECTED', 'ChatGPT Codex rejected the image generation request.')
}

async function imageFailure(response) {
  const fallback = imageHttpFailure(response.status)
  if (![402, 429].includes(response.status)) {
    await response.body?.cancel().catch(() => {})
    return fallback
  }
  // Never expose arbitrary server text to a tool result.
  try {
    const chunks = []
    let bytes = 0
    for await (const chunk of response.body) {
      if ((bytes += chunk.length) > 65536) return fallback
      chunks.push(chunk)
    }
    const { error } = JSON.parse(Buffer.concat(chunks).toString())
    const after = Number(error?.resets_in_seconds ?? response.headers.get('retry-after'))
    const time = error?.resets_at ?? (after > 0 ? Math.floor(Date.now() / 1000) + after : 0)
    if (Number.isSafeInteger(time) && time > 0 && time < 253402300800) {
      return failure('CODEX_IMAGE_LIMIT', 'Codex image limit. Reset: ' + new Date(time * 1000).toISOString())
    }
  } catch {}
  return fallback
}

function outputOptions(gif, transparent) {
  const invalid = () => failure('CODEX_IMAGE_OPTIONS', 'Invalid background or GIF parameters.')
  if (typeof transparent !== 'boolean') throw invalid()
  const output = { background: transparent ? 'transparent' : 'opaque' }
  if (gif === undefined) return output
  if (!gif || typeof gif !== 'object' || Array.isArray(gif)) throw invalid()
  output.output_format = 'gif'
  for (const [key, value] of Object.entries(gif)) {
    const bounds = key === 'frame_count' ? [2, 16] : key === 'frame_duration_ms' ? [20, 2000] : null
    if (!bounds || !Number.isInteger(value) || value < bounds[0] || value > bounds[1]) throw invalid()
    output[key] = value
  }
  return output
}

async function readImageResponse(response, signal) {
  if (Number(response.headers.get('content-length')) > responseLimit) {
    await response.body?.cancel().catch(() => {})
    throw invalidImage()
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of response.body ?? []) {
      signal.throwIfAborted()
      size += chunk.byteLength
      if (size > responseLimit) throw invalidImage()
      chunks.push(chunk)
    }
  } catch (error) {
    if (error instanceof HarnessError) throw error
    throw uncertain()
  }
  let payload
  try { payload = JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }
  catch { throw invalidImage() }
  if (!Array.isArray(payload?.data) || payload.data.length !== 1) throw invalidImage()
  return decodeImage(payload.data[0]?.b64_json)
}

function decodeImage(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > encodedLimit) {
    throw invalidImage()
  }
  const data = Buffer.from(encoded, 'base64')
  if (data.length > imageLimit || data.toString('base64') !== encoded) throw invalidImage()
  if (/^GIF8[79]a$/.test(data.subarray(0, 6).toString('latin1'))) return { data, mediaType: 'image/gif' }
  if (data.subarray(0, 8).equals(pngSignature)) return { data, mediaType: 'image/png' }
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { data, mediaType: 'image/jpeg' }
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return { data, mediaType: 'image/webp' }
  }
  throw invalidImage()
}

async function accessToken(credentials, oauth, account, signal) {
  signal?.throwIfAborted()
  const cancelled = Promise.withResolvers()
  const abort = () => cancelled.reject(signal.reason)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    // A caller can stop waiting while the credential store finishes its shared refresh.
    return await Promise.race([credentials.accessToken(oauth, account), cancelled.promise])
  } catch (error) {
    if (error instanceof CodexAuthError) throw failure(error.code, error.message)
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

export function createCodexImageGenerator({ credentials, oauth, fetch = globalThis.fetch }) {
  return async (value, signal, expectedAccount, { references = [], beforeSubmit, transparent = false, gif, turnId } = {}) => {
    signal?.throwIfAborted()
    const prompt = value?.trim()
    if (!prompt) throw failure('CODEX_IMAGE_PROMPT', 'Provide a text prompt for the image.')
    const account = await credentials.catalogIdentity()
    signal?.throwIfAborted()
    if (!account || (expectedAccount !== undefined && expectedAccount !== account)) throw accountChanged()
    const token = await accessToken(credentials, oauth, account, signal)
    if (await credentials.catalogIdentity() !== account) throw accountChanged()
    signal?.throwIfAborted()

    const deadline = AbortSignal.timeout(requestDeadline)
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    const encoded = Buffer.from(JSON.stringify({
      model: 'gpt-image-2', prompt, ...outputOptions(gif, transparent), quality: 'auto', size: 'auto',
      ...(references.length ? { images: references.map(({ mediaType, data }) =>
        ({ image_url: `data:${mediaType};base64,${Buffer.from(data).toString('base64')}` })) } : {}),
    }))
    // A stream body keeps Undici from replaying the billed POST on a reused connection (HTTP 421).
    const body = new ReadableStream({
      start(stream) { stream.enqueue(encoded); stream.close() },
    })
    signal?.throwIfAborted()
    beforeSubmit?.()
    let result
    try {
      let response
      try {
        response = await fetch(`${imagesURL}/${references.length ? 'edits' : 'generations'}`, {
          method: 'POST', signal: requestSignal, redirect: 'error', duplex: 'half', body,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Content-Length': String(encoded.length),
            Authorization: `Bearer ${token}`,
            'ChatGPT-Account-Id': account,
            'X-Codex-Image-Turn-Id': turnId ?? randomUUID(),
            originator: 'dsh-codex-responses',
          },
        })
      } catch { throw uncertain() }
      if (!response.ok) {
        throw await imageFailure(response)
      }
      result = await readImageResponse(response, requestSignal)
      if (gif && result.mediaType !== 'image/gif') throw failure('CODEX_IMAGE_GIF', 'The server did not return a GIF.')
    } catch (error) {
      signal?.throwIfAborted()
      if (deadline.aborted) throw uncertain()
      throw error
    }
    if (await credentials.catalogIdentity() !== account) throw accountChanged()
    signal?.throwIfAborted()
    return result
  }
}

const dimensions = { width: { type: 'integer', required: true }, height: { type: 'integer', required: true } }
const attachment = {
  type: 'object', additionalProperties: false,
  properties: {
    attachmentId: { type: 'string', required: true },
    mediaType: { type: 'string', required: true, enum: mediaTypes },
    bytes: { type: 'integer', required: true },
    ...dimensions,
    name: { type: 'string' },
    originalDimensions: { type: 'object', additionalProperties: false, properties: dimensions },
  },
}

const fileNames = {
  'image/png': 'codex-image.png', 'image/jpeg': 'codex-image.jpg',
  'image/webp': 'codex-image.webp', 'image/gif': 'codex-animation.gif',
}
const savedResult = path => [{ type: 'text', text: 'Image generated. Saved to ' + path }]
const imageOutput = {
  schema: {
    type: 'object', additionalProperties: false,
    properties: { path: { type: 'string', required: true }, attachment: { ...attachment, required: true } },
  },
  render: (_args, { path }) => savedResult(path),
  // Retain only a session reference for explicit edits. No image block goes to the model.
  presentationMeta: (_args, { attachment }) => ({ attachment }),
}

async function loadReferences(ctx, sessionId, selections, cut, signal) {
  const observation = await ctx.get('sessionQuery')?.observeSession(sessionId, { signal, projectionMode: 'none' })
  if (!observation) throw missingImageReference()
  let refs
  try { refs = selectCodexImageReferences(observation.events, selections, cut) }
  finally { observation[Symbol.dispose]() }
  const images = []
  let bytes = 0
  for (const ref of refs) {
    signal.throwIfAborted()
    if (!mediaTypes.includes(ref.mediaType) || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1 || bytes + ref.bytes > imageLimit) {
      throw missingImageReference()
    }
    bytes += ref.bytes
    try {
      const image = await ctx.attachments.readImage(ref, signal)
      images.push({ data: image.data, mediaType: image.ref.mediaType })
    } catch {
      signal.throwIfAborted()
      throw missingImageReference()
    }
  }
  return images
}

export async function loadLocalImages(ctx, exec, paths, signal) {
  const fs = ctx.get('fs')
  const approval = ctx.get('approval')
  const cwd = exec.agent.session.header?.cwd
  if (!fs || !approval || !Array.isArray(paths) || !paths.length || paths.length > maxReferences) throw missingImageReference()
  const images = []
  let remaining = imageLimit
  for (const path of paths) {
    signal.throwIfAborted()
    if (typeof path !== 'string' || !path || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(path)
        || !/\.(png|jpe?g|webp)$/iu.test(path) || /^[\\/]{2}/u.test(path)) throw missingImageReference()
    if (!cwd && (!isAbsolute(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(path)))) {
      throw failure('CODEX_IMAGE_REFERENCE', 'No session working directory. An absolute image path is required.')
    }
    const target = await fs.resolve(path, { cwd, signal })
    const canonical = fs.processPath(target)
    if (/^[\\/]{2}|[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(canonical)) throw missingImageReference()
    const reason = 'Read and upload this image to ChatGPT for editing? ' + canonical
    const decision = await approval.request({ agent: exec.agent, callId: exec.callId, toolName: GENERATE_IMAGE,
      signal, reason, displayReason: { en: reason, 'zh-CN': '读取并上传此图片至 ChatGPT 进行编辑？' + canonical } })
    if (decision !== 'allowed-once') throw failure('CODEX_IMAGE_DENIED', 'Image upload not approved.')
    signal.throwIfAborted()
    const data = Buffer.from(await fs.readBytes(target, signal, remaining))
    if (!data.length || data.length > remaining) throw missingImageReference()
    const image = decodeImage(data.toString('base64'))
    if (!mediaTypes.includes(image.mediaType)) throw missingImageReference()
    images.push(image)
    remaining -= data.length
  }
  return images
}

export async function registerCodexImageTool(ctx, { signal: lifetime, loginSignal, credentialKey, preferences, ...options }) {
  const generate = createCodexImageGenerator(options)
  const committed = new WeakMap()
  const turns = new WeakMap()
  // DSH 0.3 captures declarations synchronously before agent/pre-step.
  // DSH 0.2.2 checks the registration's when predicate instead.
  const registry = typeof pipeline.AgentToolRegistry === 'function' ? new pipeline.AgentToolRegistry() : undefined
  // Cache only availability and identity. The generator rechecks before sending.
  let account
  let revision = 0
  async function refreshIdentity() {
    const current = ++revision
    account = undefined
    try {
      const identity = await options.credentials.catalogIdentity()
      if (current === revision && !lifetime?.aborted) account = identity
    } catch {} // A failed read must never expose a tool.
  }
  ctx.on('credentials/record-updated', key => {
    if (key === credentialKey) void refreshIdentity()
  })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      const agent = ctx.agents.get(session.id)
      if (!agent || agent.session !== session || !account || lifetime?.aborted) return
      turns.set(session, { agent, account, login: loginSignal?.(), startSeq: event.seq, submitted: 0, id: randomUUID() })
      registry?.set(agent, [GENERATE_IMAGE])
      return
    }
    const turn = turns.get(session)
    if (!turn) return
    if (event.type === 'step/start') turn.generatedBefore = event.seq
    // Keep sibling calls in the same batch bound to the original definition.
    if (event.type === 'turn/end' || (event.type === 'step/end' &&
      (turn.submitted >= turn.limit || turn.account !== account || turn.login?.aborted))) {
      registry?.set(turn.agent, [])
      turns.delete(session)
    }
  })
  const prompt = { type: 'string', required: true, description: 'Describe the image or edits.' }

  const tool = defineTool({
    name: GENERATE_IMAGE, description: 'Generate or edit one image using the ChatGPT Codex subscription.',
    parameters: {
      prompt,
      transparent_background: { type: 'boolean', description: 'Transparent background, default false.' },
      gif: { type: 'object', additionalProperties: false, description: 'Looping GIF output.', properties: {
        frame_count: { type: 'integer', description: '2–16 frames, default 9.' },
        frame_duration_ms: { type: 'integer', description: '20–2000 milliseconds per frame, default 200.' },
      } },
      referenced_image_paths: { type: 'array', items: { type: 'string' },
        description: '1–5 local PNG, JPEG or WebP paths for editing, instead of references.' },
      references: { type: 'array', description: '1–5 session images for editing, in input order.',
        items: { type: 'object', additionalProperties: false, properties: {
          source: { type: 'string', required: true, enum: ['current_upload', 'latest_generated', 'recent'] },
          index: { type: 'integer', required: true, description: 'One-based. For recent, 1 is newest among the last five uploads and Codex results.' },
        } } },
    }, output: imageOutput,
    async execute({ prompt: text, count, references: selections, referenced_image_paths: paths,
      gif, transparent_background: transparent = false }, exec) {
      const turn = turns.get(exec.agent?.session)
      if (!turn || turn.agent !== exec.agent || turn.login?.aborted) throw accountChanged()
      const { generatedBefore } = turn
      turn.limit ??= (await preferences?.read())?.imageLimit ?? 1
      outputOptions(gif, transparent)
      if (paths !== undefined && selections !== undefined) throw missingImageReference()
      if (turn.submitted >= turn.limit) throw turnLimit()
      const signal = AbortSignal.any([exec.signal, lifetime, turn.login].filter(Boolean))
      // A model resuming an older request may still send the former count field.
      if (count !== undefined && count !== 1) throw failure('CODEX_IMAGE_COUNT', 'Only one output image is supported.')
      const references = paths !== undefined ? await loadLocalImages(ctx, exec, paths, signal)
        : selections !== undefined ? await loadReferences(ctx, exec.agent.session.id, selections,
        { turnStart: turn.startSeq, generatedBefore }, signal) : []
      let image
      try {
        image = await generate(text, signal, turn.account, {
          references, gif, transparent, turnId: turn.id,
          beforeSubmit() {
            if (turn.submitted >= turn.limit) throw turnLimit()
            turn.submitted++
          },
        })
      } catch (error) {
        exec.signal.throwIfAborted()
        if (turn.login?.aborted) throw accountChanged()
        throw error
      }
      signal.throwIfAborted()
      try {
        // Normalization can change format or flatten GIFs. Return the verbatim file's path.
        const attachment = await ctx.attachments.saveImage(image)
        const file = await ctx.attachments.saveFile({ data: image.data, name: fileNames[image.mediaType] })
        const hostPath = ctx.attachments.fileHostPath(file)
        const fs = ctx.get('fs')
        const path = hostPath && (fs ? fs.processPathFromHostPath(hostPath) : hostPath)
        if (!path) throw failure('CODEX_IMAGE_PATH', 'Image saved, but no readable path is available in this session.')
        committed.set(exec.token, path)
        return { path, attachment }
      } catch (error) {
        if (error?.code === 'CODEX_IMAGE_PATH') throw error
        throw failure('CODEX_IMAGE_SAVE', 'The image was generated, but DSH could not save it.')
      }
    },
    finalizeContent(exec, result) {
      const path = committed.get(exec.token)
      if (result.error?.info?.code === 'ABORTED' && path) return savedResult(path)
    },
  })
  if (registry) {
    ctx.effect(() => registry.register(tool), GENERATE_IMAGE)
    ctx.tools.include(registry)
  } else {
    ctx.tools.register(tool, {
      when({ agent }) {
        const turn = turns.get(agent?.session)
        return !!turn && turn.agent === agent && turn.account === account && !turn.login?.aborted && !lifetime?.aborted
      },
    })
  }
  await refreshIdentity()
}
