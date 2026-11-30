'use strict';
require('dotenv').config();
const fs = require('fs');
(async () => {
  const res = await fetch('http://127.0.0.1:5000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) {
    console.error('LOGIN_FAIL', res.status, json.message);
    process.exit(1);
  }
  const data = json.data;
  fs.writeFileSync('tmp-session.json', JSON.stringify({
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
    mustChangePassword: !!data.mustChangePassword,
  }));
  const list = await fetch('http://127.0.0.1:5000/api/customers?page=1&limit=5', {
    headers: { Authorization: `Bearer ${data.accessToken}` },
  });
  const body = await list.text();
  console.log('CUSTOMERS', list.status, body.slice(0, 400));
})().catch((e) => { console.error(e.message); process.exit(1); });
