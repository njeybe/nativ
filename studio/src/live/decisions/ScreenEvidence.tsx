import { useEffect, useState } from 'react'
import { Notice } from '../../components/ui/Notice'
import { api } from '../client'
import { proofSchema, type Proof, type ProofCriterion } from '../contract'
import { ArtifactList } from '../Proofs'

export type Evidence =
  | { status: 'loading' }
  | { status: 'current'; proof: Proof; criterion: ProofCriterion }
  | { status: 'stale' }
  | { status: 'failed' }

const PICTURE_KINDS = ['screenshot', 'recording']

/** Current only when the latest attempt holds this criterion with a picture and nothing changed since. */
export function evidenceOf(proof: Proof, criterionId: string): Evidence {
  const criterion = proof.criteria.find((item) => item.id === criterionId)
  const picture = criterion?.artifacts.some((file) => PICTURE_KINDS.includes(file.kind))
  if (!criterion || criterion.stale || !proof.attempt || !picture) return { status: 'stale' }
  return { status: 'current', proof, criterion }
}

/** Reads the task's evidence once per task; no task or criterion means nothing is current. */
export function useScreenEvidence(task: string | null, criterionId: string | null): Evidence {
  const [read, setRead] = useState<{ task: string; proof?: Proof }>()
  useEffect(() => {
    if (!task) return
    let active = true
    api('proofs?task=' + encodeURIComponent(task))
      .then((data) => {
        if (active) setRead({ task, proof: proofSchema.parse(data) })
      })
      .catch(() => {
        if (active) setRead({ task })
      })
    return () => {
      active = false
    }
  }, [task])
  if (!task || !criterionId) return { status: 'stale' }
  if (read?.task !== task) return { status: 'loading' }
  if (!read.proof) return { status: 'failed' }
  return evidenceOf(read.proof, criterionId)
}

/** The picture or recording of the one criterion the owner judges; never a pass or fail pair. */
export function ScreenEvidence({ evidence }: { evidence: Evidence }) {
  if (evidence.status === 'loading') return <p role="status">Loading evidence…</p>
  if (evidence.status === 'stale') {
    return <Notice>There is no current evidence for this screen. A fresh check is needed.</Notice>
  }
  if (evidence.status === 'failed') {
    return <Notice error>Could not load the evidence. A fresh check is needed.</Notice>
  }
  const { proof, criterion } = evidence
  const pictures = criterion.artifacts.filter((file) => PICTURE_KINDS.includes(file.kind))
  return (
    <div className="screen-evidence">
      <p>{criterion.text}</p>
      <ArtifactList proof={proof} files={pictures} />
    </div>
  )
}
