import { useState } from 'react'
import { Card } from '../../components/ui/Card'
import { ChoiceGroup } from '../../components/ui/ChoiceGroup'
import { EmptyState } from '../../components/ui/EmptyState'
import { Notice } from '../../components/ui/Notice'
import type { Snapshot } from '../contract'
import { useDetail } from '../RunLog'
import { stamp } from '../summary'
import { offlineText } from './job-texts'
import {
  currentTimeZone,
  moneyText,
  tokenText,
  tokensOf,
  usageQuery,
  usageRows,
  type UsageReply,
  type UsageView,
} from './usage-rows'

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

const views: UsageView[] = ['Day', 'Model', 'Role']

export function Usage({ data, owner, offline }: Props) {
  const live = owner && !offline
  const usage = useDetail<UsageReply>(
    live ? 'usage/breakdown?' + usageQuery(currentTimeZone()) : undefined,
    'usage',
  )
  const [view, setView] = useState<UsageView>('Day')

  if (!owner) {
    return <Notice>Read-only. To see usage, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        {offlineText} Showing the last update from {stamp(data.at)}. Usage is paused.
      </Notice>
    )
  }
  if (!usage.data) return usage.status ?? null
  const { breakdown } = usage.data
  if (breakdown.total.records === 0) return <EmptyState title="No usage recorded yet" />
  const rows = usageRows(breakdown, view)
  const { total } = breakdown

  return (
    <>
      <div className="technical-intro">
        <span>Usage and cost estimates for this week</span>
        <span>Updated {stamp(data.at)}</span>
      </div>
      <div className="usage-grid">
        <Card className="technical-panel">
          <div className="usage-panel-head">
            <h2>Usage</h2>
            <ChoiceGroup label="Group by" options={views} value={view} onChange={setView} compact />
          </div>
          <div className="usage-row usage-head">
            <span>{view}</span>
            <span>Tokens</span>
            <span>Estimate</span>
          </div>
          {rows.map((row) => (
            <div className="usage-row" key={row.key}>
              <div className="usage-name">
                <b>{row.label}</b>
                <small>
                  Input {tokenText(row.inputTokens)} · Output {tokenText(row.outputTokens)}
                </small>
                <span className="usage-bar">
                  <span style={{ width: `${row.share * 100}%` }} />
                </span>
              </div>
              <span className="usage-value">{tokenText(row.tokens)}</span>
              <span className="usage-value">{moneyText(row.estimateUsd)}</span>
            </div>
          ))}
        </Card>
        <Card className="usage-total">
          <h2>Project total</h2>
          <p className="usage-figure">{tokenText(tokensOf(total))}</p>
          <p>Tokens used</p>
          <p className="usage-figure">{moneyText(total.estimateUsd)}</p>
          <p>Estimated cost at API rates</p>
          <p>
            This shows what the same usage would cost at API rates. A subscription isn’t billed per
            token. The estimate also covers cached text, which the token counts leave out.
          </p>
          <p className="usage-note">Grouped by the day the cost arose.</p>
        </Card>
      </div>
    </>
  )
}
