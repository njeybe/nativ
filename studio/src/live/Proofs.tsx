import { useEffect, useState } from 'react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { api } from './client'
import {
  decisionSchema,
  proofSchema,
  type Proof,
  type ProofArtifact,
  type ProofCriterion,
} from './contract'

function Artifact({ file, query }: { file: ProofArtifact; query: string }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    async function load() {
      // Native media requests cannot send the signed-in host's required header.
      const response = await fetch('/api/proof-file?' + query, {
        headers: { 'X-Studio': '1' },
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) throw Error('Artifact unavailable')
      const blob = await response.blob()
      if (controller.signal.aborted) return
      if (file.kind === 'screenshot') {
        const reader = new FileReader()
        reader.onload = () => setSrc(String(reader.result))
        reader.onerror = () => setFailed(true)
        reader.readAsDataURL(blob)
      } else {
        url = URL.createObjectURL(blob)
        setSrc(url)
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [query, file.kind])
  if (!src && !failed) return <small>Loading {file.kind}…</small>
  if (failed && !src) return <small>{file.name} unavailable</small>
  if (file.kind === 'screenshot')
    return failed ? (
      <small>Screenshot unavailable</small>
    ) : (
      <img src={src} alt={file.name} onError={() => setFailed(true)} />
    )
  if (file.kind === 'recording' && !failed)
    return (
      <video controls playsInline src={src} aria-label={file.name} onError={() => setFailed(true)} />
    )
  return (
    <a href={src} download={file.name}>
      {failed ? 'Download recording' : file.kind === 'requests' ? 'Request log' : 'Console log'}
    </a>
  )
}

/** The saved files of one criterion's attempt; none is shown without an attempt. */
export function ArtifactList({ proof, files }: { proof: Proof; files: ProofArtifact[] }) {
  if (!proof.attempt || !files.length) return null
  const attempt = proof.attempt
  return (
    <div className="proof-files">
      {files.map((file) => {
        const query = new URLSearchParams({
          task: proof.task,
          attempt,
          check: file.check,
          file: file.name,
        }).toString()
        return <Artifact key={query} file={file} query={query} />
      })}
    </div>
  )
}

type Decide = (id: string, result: 'pass' | 'fail', note: string) => Promise<void>

function Criterion({
  item,
  proof,
  decide,
  busy,
}: {
  item: ProofCriterion
  proof: Proof
  decide: Decide
  busy: boolean
}) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function save(result: 'pass' | 'fail') {
    setSaving(true)
    setError('')
    try {
      await decide(item.id, result, note)
      setNote('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save decision.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <article>
      <div className="proof-meta">
        <code>{item.id}</code>
        <strong data-outcome={item.outcome}>{item.outcome}</strong>
        {item.stale && <span>Stale</span>}
      </div>
      <h3>{item.text}</h3>
      {item.reason && <p>{item.reason}</p>}
      {item.stale && (
        <p>
          {item.review
            ? 'The evidence changed. Decide again.'
            : 'Run the check again for current evidence.'}
        </p>
      )}
      <ArtifactList proof={proof} files={item.artifacts} />
      {item.review && (
        <div className="proof-actions">
          <Input
            label="Note (optional)"
            maxLength={500}
            value={note}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button disabled={busy} onClick={() => save('pass')}>
            Pass
          </Button>
          <Button disabled={busy} onClick={() => save('fail')}>
            Fail
          </Button>
          {saving && <small role="status">Saving…</small>}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  )
}

export async function submitDecision(
  task: string,
  criterion: string,
  result: 'pass' | 'fail',
  note: string,
) {
  const payload = decisionSchema.parse({ task, criterion, result, note: note.trim() || undefined })
  await api('proofs/decide', 'POST', payload)
}

export function Proofs({ task }: { task: string }) {
  return <Review key={task} task={task} />
}

function Review({ task }: { task: string }) {
  const [proof, setProof] = useState<Proof>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    api('proofs?task=' + encodeURIComponent(task))
      .then((data) => {
        if (active) setProof(proofSchema.parse(data))
      })
      .catch(() => {
        if (active)
          setError(
            revision && proof
              ? 'Decision saved. Could not refresh evidence.'
              : 'Could not load evidence.',
          )
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [task, revision])
  const decide: Decide = async (criterion, result, note) => {
    setBusy(true)
    try {
      await submitDecision(task, criterion, result, note)
      setRevision((value) => value + 1)
    } catch (err) {
      setBusy(false)
      throw err
    }
  }
  function retry() {
    setError('')
    setBusy(true)
    setRevision((value) => value + 1)
  }
  return <ReviewPanel {...{ proof, error, busy, decide, retry }} />
}

export function ReviewPanel({
  proof,
  error,
  busy,
  decide,
  retry,
}: {
  proof?: Proof
  error: string
  busy: boolean
  decide: Decide
  retry: () => void
}) {
  return (
    <section className="proofs" aria-label="Review">
      <h2>Review</h2>
      {error ? (
        <p role="alert">
          {error} <Button onClick={retry}>Retry</Button>
        </p>
      ) : !proof ? (
        <p role="status">Loading evidence…</p>
      ) : !proof.criteria.length ? (
        <p>Nothing to review.</p>
      ) : (
        proof.criteria.map((item) => <Criterion key={item.id} {...{ item, proof, decide, busy }} />)
      )}
    </section>
  )
}
