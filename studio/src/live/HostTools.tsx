import { Card } from '../components/ui/Card'

const list = { display: 'grid', gap: 'var(--space-2)', paddingInlineStart: '1.25rem' }

export function HostTools() {
  return (
    <section aria-labelledby="host-tools-heading">
      <h2 id="host-tools-heading">Host tools</h2>
      <p>These tools open only on the computer running nativ.</p>
      <div className="monitor-grid">
        <Card>
          <h3>Available on the host</h3>
          <ul style={list}>
            <li>Browse database tables, check for schema drift and preview migrations.</li>
            <li>Edit database records.</li>
            <li>Manage provider credentials.</li>
            <li>Review sensitive decisions.</li>
            <li>Pair devices or revoke their access.</li>
          </ul>
        </Card>
        <Card>
          <h3>Open the database</h3>
          <ol style={list}>
            <li>
              In another terminal in the project folder, run <code>nativ studio --legacy</code> to
              open the previous Studio.
            </li>
            <li>If the browser doesn’t open, open the private launch link from that terminal.</li>
            <li>
              In the previous Studio, press <kbd>Ctrl</kbd> + <kbd>K</kbd> (<kbd>Cmd</kbd> +{' '}
              <kbd>K</kbd> on a Mac), type <strong>Database</strong>, then choose{' '}
              <strong>Go to Database</strong>.
            </li>
          </ol>
          <p>
            For devices, use the terminal where Studio is running. At the <code>studio&gt;</code>{' '}
            prompt, enter <code>pair</code> for a viewer, <code>owner</code> for an owner, or{' '}
            <code>open</code> for a new sign-in link on this computer. Use{' '}
            <code>list</code> to find a device ID, then <code>revoke &lt;id&gt;</code> to remove access.
          </p>
        </Card>
      </div>
    </section>
  )
}
