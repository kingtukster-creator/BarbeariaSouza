// =============================================================
// Login - autentica no backend, guarda o JWT em sessionStorage
// e redireciona para /admin
// =============================================================
const API = "/api/v1";
const ACCESS_KEY = "bb_access";
const REFRESH_KEY = "bb_refresh";
const USER_KEY = "bb_user";

const form = document.getElementById("loginForm");
const errEl = document.getElementById("loginError");
const submitBtn = document.getElementById("submitBtn");
const submitText = document.getElementById("submitText");

// Mostrar/ocultar senha
const togglePass = document.getElementById("togglePass");
const passInput = document.getElementById("password");
togglePass.addEventListener("click", () => {
  const isPass = passInput.type === "password";
  passInput.type = isPass ? "text" : "password";
  togglePass.innerHTML = isPass
    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5"><path d="M2 2l20 20"/><path d="M6.7 6.7A10.7 10.7 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.3-1.3"/><path d="M9.9 4.2A9.7 9.7 0 0 1 12 4c7 0 10 7 10 7a13.6 13.6 0 0 1-1.7 2.7"/><circle cx="12" cy="12" r="3"/></svg>'
    : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
});

function showError(msg) {
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.classList.add("hidden");
  submitBtn.disabled = true;
  submitText.textContent = "Entrando...";

  const username = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value;

  if (!username || !password) {
    showError("Preencha usuario e senha.");
    submitBtn.disabled = false;
    submitText.textContent = "Entrar";
    return;
  }

  try {
    const res = await fetch(`${API}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      showError(data.message || "Falha no login.");
      submitBtn.disabled = false;
      submitText.textContent = "Entrar";
      return;
    }

    sessionStorage.setItem(ACCESS_KEY, data.data.access_token);
    sessionStorage.setItem(REFRESH_KEY, data.data.refresh_token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(data.data.user));
    // pequeno delay para feedback
    submitText.textContent = "OK!";
    setTimeout(() => { window.location.href = "/admin"; }, 350);
  } catch (err) {
    showError("Erro de conexao: " + err.message);
    submitBtn.disabled = false;
    submitText.textContent = "Entrar";
  }
});
