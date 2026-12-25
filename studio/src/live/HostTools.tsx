import { Card } from '../components/ui/Card'

const list = { display: 'grid', gap: 'var(--space-2)', paddingInlineStart: '1.25rem' }

export function HostTools() {
  return (
    <section aria-labelledby="host-tools-heading">
      <h2 id="host-tools-heading">Computer tools</h2>
      <p>These tools open only on the computer running nativ.</p>
      <div className="monitor-grid">
        <Card>
          <h3>Available on this computer</h3>
          <ul style={list}>
            <li>Browse database tables, check for schema drift and preview migrations.</li>
            <li>Edit database records.</li>
            <li>Manage provider credentials.</li>
            <li>Review sensitive decisions.</li>
          </ul>
        </Card>
        <Card>
          <h3>Open the database</h3>
          <ol style={list}>
            <li>
              In another terminal in the project folder, run <code>nativ studio --legacy</code> to
              open the previous Studio.
            </li>
            <li>If the browser doesn’t open, open the launch link printed in that terminal.</li>
            <li>
              In the previous Studio, press <kbd>Ctrl</kbd> + <kbd>K</kbd> (<kbd>Cmd</kbd> +{' '}
              <kbd>K</kbd> on a Mac), type <strong>Database</strong>, then choose{' '}
              <strong>Go to Database</strong>.
            </li>
          </ol>
        </Card>
      </div>
    </section>
  )
}
