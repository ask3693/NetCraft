import type { Express, Request, Response } from 'express';

const SANDBOX_COOKIE = 'pagecraft_sandbox_auth';

function renderShell(title: string, activeNav: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Acme Cloud Portal</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #f1f5f9; color: #0f172a; }
    header { background: #0f172a; color: #fff; padding: 14px 24px; display: flex; align-items: center; justify-content: space-between; }
    nav a { color: #cbd5e1; text-decoration: none; margin-left: 18px; font-size: 14px; font-weight: 500; }
    nav a.active, nav a:hover { color: #fff; }
    main { max-width: 960px; margin: 32px auto; padding: 0 20px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 24px; margin-bottom: 20px; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #334155; }
    input, select { width: 100%; padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; margin-bottom: 14px; }
    button { background: #2563eb; color: #fff; border: 0; padding: 10px 16px; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #e2e8f0; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    .hint { font-size: 12px; color: #64748b; margin-top: 8px; }
  </style>
</head>
<body>
  <header>
    <strong>Acme Cloud Portal</strong>
    <nav aria-label="Primary Navigation">
      <a href="/sandbox/dashboard" data-testid="nav-dashboard" class="${activeNav === 'dashboard' ? 'active' : ''}">Dashboard</a>
      <a href="/sandbox/orders" data-testid="nav-orders" class="${activeNav === 'orders' ? 'active' : ''}">Orders</a>
      <a href="/sandbox/settings" data-testid="nav-settings" class="${activeNav === 'settings' ? 'active' : ''}">Settings</a>
      <a href="/sandbox/logout" data-testid="nav-logout">Sign Out</a>
    </nav>
  </header>
  <main>${body}</main>
</body>
</html>`;
}

function getCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export function mountSandboxPortal(app: Express): void {
  app.get('/sandbox', (_req: Request, res: Response) => {
    res.redirect('/sandbox/login');
  });

  app.get('/sandbox/login', (_req: Request, res: Response) => {
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Sign In — Acme Cloud Portal</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fafc; color: #0f172a; }
    .box { width: 380px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    p { margin: 0 0 20px; font-size: 13px; color: #475569; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input { width: 100%; padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; margin-bottom: 14px; }
    button { width: 100%; background: #2563eb; color: #fff; border: 0; padding: 10px; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
    .note { margin-top: 14px; font-size: 12px; color: #64748b; background: #f8fafc; padding: 10px; border-radius: 6px; border: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <main class="box">
    <h1>Sign in to Acme Portal</h1>
    <p>Enter any demo credentials to test interactive authentication &amp; MFA.</p>
    <form method="GET" action="/sandbox/mfa">
      <label for="email">Work Email</label>
      <input id="email" name="email" type="email" placeholder="qa.engineer@acme.io" value="qa.engineer@acme.io" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" placeholder="Enter password" value="TestPass123!" required />
      <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
        <input type="checkbox" name="remember" style="width:auto;margin:0;" /> Remember this device
      </label>
      <button type="submit" data-testid="login-submit" style="margin-top:14px;">Continue to MFA</button>
    </form>
    <div class="note">Interactive Sandbox Target: complete login &amp; MFA in the remote browser, then capture or crawl authenticated modules.</div>
  </main>
</body>
</html>`);
  });

  app.get('/sandbox/mfa', (_req: Request, res: Response) => {
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Two-Factor Verification — Acme Cloud Portal</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fafc; color: #0f172a; }
    .box { width: 380px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    p { margin: 0 0 20px; font-size: 13px; color: #475569; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 16px; letter-spacing: 4px; margin-bottom: 14px; }
    button { width: 100%; background: #2563eb; color: #fff; border: 0; padding: 10px; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <main class="box">
    <h1>Two-Factor Authentication</h1>
    <p>Enter your 6-digit authenticator code (any 6 digits work in sandbox).</p>
    <form method="GET" action="/sandbox/complete-mfa">
      <label for="otp-code">Verification Code</label>
      <input id="otp-code" name="code" type="text" placeholder="123456" maxlength="6" required />
      <button type="submit" data-testid="verify-mfa-btn">Verify &amp; Open Portal</button>
    </form>
  </main>
</body>
</html>`);
  });

  app.get('/sandbox/complete-mfa', (_req: Request, res: Response) => {
    res.setHeader('Set-Cookie', `${SANDBOX_COOKIE}=authenticated; Path=/sandbox; HttpOnly`);
    res.redirect('/sandbox/dashboard');
  });

  app.get('/sandbox/logout', (_req: Request, res: Response) => {
    res.setHeader('Set-Cookie', `${SANDBOX_COOKIE}=; Path=/sandbox; Max-Age=0`);
    res.redirect('/sandbox/login');
  });

  app.get('/sandbox/dashboard', (req: Request, res: Response) => {
    if (getCookie(req, SANDBOX_COOKIE) !== 'authenticated') {
      res.redirect('/sandbox/login');
      return;
    }
    res.send(
      renderShell(
        'Operations Dashboard',
        'dashboard',
        `<div class="card">
          <h1>Operations Overview</h1>
          <p>Authenticated workspace showing active deployments and quick actions.</p>
          <div class="grid">
            <div class="card"><strong>Active Environments</strong><p>14 Staging Nodes</p></div>
            <div class="card"><strong>Pending Approvals</strong><p>3 Release Gates</p></div>
            <div class="card"><strong>Mean Latency</strong><p>112 ms</p></div>
          </div>
          <label for="env-filter">Filter Environment</label>
          <select id="env-filter" data-testid="dashboard-env-select">
            <option value="all">All Environments</option>
            <option value="staging">Staging</option>
            <option value="production">Production</option>
          </select>
          <button type="button" data-testid="refresh-metrics-btn">Refresh Metrics</button>
        </div>`
      )
    );
  });

  app.get('/sandbox/orders', (req: Request, res: Response) => {
    if (getCookie(req, SANDBOX_COOKIE) !== 'authenticated') {
      res.redirect('/sandbox/login');
      return;
    }
    res.send(
      renderShell(
        'Order Management',
        'orders',
        `<div class="card">
          <h1>Orders &amp; Fulfillment</h1>
          <label for="order-search">Search Order ID</label>
          <input id="order-search" type="search" placeholder="Search ORD-1042..." data-testid="order-search-input" />
          <label for="order-status">Order Status</label>
          <select id="order-status" data-testid="order-status-filter">
            <option value="all">All Statuses</option>
            <option value="processing">Processing</option>
            <option value="shipped">Shipped</option>
          </select>
          <button type="button" data-testid="create-order-btn">Create Purchase Order</button>
        </div>
        <div class="card">
          <table>
            <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              <tr><td>ORD-1042</td><td>Northwind Corp</td><td>Processing</td><td><a href="/sandbox/orders" data-testid="inspect-order-1042">Inspect</a></td></tr>
              <tr><td>ORD-1043</td><td>Contoso Labs</td><td>Shipped</td><td><a href="/sandbox/orders" data-testid="inspect-order-1043">Inspect</a></td></tr>
            </tbody>
          </table>
        </div>`
      )
    );
  });

  app.get('/sandbox/settings', (req: Request, res: Response) => {
    if (getCookie(req, SANDBOX_COOKIE) !== 'authenticated') {
      res.redirect('/sandbox/login');
      return;
    }
    res.send(
      renderShell(
        'Workspace Settings',
        'settings',
        `<div class="card">
          <h1>Workspace &amp; Security Settings</h1>
          <form onsubmit="return false;">
            <label for="org-name">Organization Name</label>
            <input id="org-name" type="text" value="Acme QA Engineering" data-testid="org-name-input" />
            <label for="notify-email">Alert Recipient Email</label>
            <input id="notify-email" type="email" value="alerts@acme.io" data-testid="notify-email-input" />
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
              <input type="checkbox" checked style="width:auto;margin:0;" data-testid="enforce-mfa-toggle" /> Enforce MFA for all workspace members
            </label>
            <button type="submit" data-testid="save-settings-btn" style="margin-top:12px;">Save Preferences</button>
          </form>
        </div>`
      )
    );
  });
}
