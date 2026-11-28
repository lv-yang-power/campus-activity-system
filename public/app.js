const loading = document.getElementById('loading');
const loginView = document.getElementById('login-view');
const dashboardView = document.getElementById('dashboard-view');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const loginButton = document.getElementById('login-button');

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || '请求失败');
  return body.data;
}

function showLogin() {
  loading.hidden = true;
  dashboardView.hidden = true;
  loginView.hidden = false;
}

function showDashboard(user) {
  document.getElementById('display-name').textContent = user.username;
  document.getElementById('display-role').textContent = user.role === 'maintainer' ? '维护人员' : '活动管理员';
  loading.hidden = true;
  loginView.hidden = true;
  dashboardView.hidden = false;
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.hidden = true;
  loginButton.disabled = true;
  try {
    const user = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: loginForm.elements.namedItem('username').value,
        password: loginForm.elements.namedItem('password').value,
      }),
    });
    loginForm.reset();
    showDashboard(user);
  } catch (error) {
    loginError.textContent = error.message;
    loginError.hidden = false;
  } finally {
    loginButton.disabled = false;
  }
});

document.getElementById('logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    showLogin();
  } catch (error) {
    alert(error.message);
  }
});

api('/api/auth/me').then(showDashboard).catch(showLogin);
