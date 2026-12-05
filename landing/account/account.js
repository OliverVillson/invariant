(() => {
  const copy = {
    fr: {
      home: '../', homeLabel: 'INVARIANT, accueil', language: 'Langue', title: 'Compte · INVARIANT', back: 'Revenir à l’accueil',
      workspaceTitle: 'Tes espaces sont dans l’app.', workspaceText: 'Rejoins une équipe avec son invitation ou crée ton propre espace depuis INVARIANT pour macOS.',
      workspaceLink: 'Découvrir l’app macOS', accountLabel: 'Compte web', loginTitle: 'Se connecter', loginText: 'Utilise le compte créé sur ce site.',
      registerTitle: 'Créer ton compte', registerText: 'Choisis un nom affiché et un mot de passe pour ton compte web.',
      profileTitle: 'Ton compte', profileText: 'Ta session web est active.',
      name: 'Nom affiché', email: 'Adresse e-mail', password: 'Mot de passe', show: 'Afficher', hide: 'Masquer',
      passwordHint: 'Entre 15 et 128 caractères. Tu peux utiliser une phrase.',
      loginAction: 'Se connecter', registerAction: 'Créer un compte', switchPrompt: 'Nouveau sur INVARIANT ?', loginPrompt: 'Déjà un compte ?', logout: 'Se déconnecter',
      checking: 'Vérification de la connexion…', retry: 'Réessayer', working: 'En cours…',
      unavailable: 'Le service de compte est indisponible sur cette adresse. Le site et l’app macOS restent accessibles.',
      invalid_input: 'Vérifie les informations saisies.', invalid_credentials: 'Adresse e-mail ou mot de passe incorrect.',
      password_length: 'Utilise un mot de passe de 15 à 128 caractères.',
      signup_unavailable: 'Ce compte est indisponible. Essaie de te connecter avec cette adresse.', signup_disabled: 'Les inscriptions sont fermées.',
      rate_limited: 'Trop de tentatives. Réessaie dans quelques minutes.', invalid_origin: 'Ouvre le compte depuis l’adresse principale du site.',
      signed_out: 'Tu es déconnecté.',
    },
    en: {
      home: '../en.html', homeLabel: 'INVARIANT, home', language: 'Language', title: 'Account · INVARIANT', back: 'Back to home',
      workspaceTitle: 'Your workspaces live in the app.', workspaceText: 'Join a team with its invitation or create a workspace in INVARIANT for macOS.',
      workspaceLink: 'Explore the macOS app', accountLabel: 'Web account', loginTitle: 'Sign in', loginText: 'Use the account you created on this site.',
      registerTitle: 'Create your account', registerText: 'Choose a display name and a password for your web account.',
      profileTitle: 'Your account', profileText: 'Your web session is active.',
      name: 'Display name', email: 'Email address', password: 'Password', show: 'Show', hide: 'Hide',
      passwordHint: 'Use 15 to 128 characters. A phrase works well.',
      loginAction: 'Sign in', registerAction: 'Create an account', switchPrompt: 'New to INVARIANT?', loginPrompt: 'Already have an account?', logout: 'Sign out',
      checking: 'Checking your connection…', retry: 'Try again', working: 'Working…',
      unavailable: 'The account service is unavailable at this address. You can still browse the site and use the macOS app.',
      invalid_input: 'Check the information you entered.', invalid_credentials: 'Incorrect email address or password.',
      password_length: 'Use a password of 15 to 128 characters.',
      signup_unavailable: 'This account is unavailable. Try signing in with this address.', signup_disabled: 'Registration is closed.',
      rate_limited: 'Too many attempts. Try again in a few minutes.', invalid_origin: 'Open your account from the main site address.',
      signed_out: 'You are signed out.',
    },
    sv: {
      home: '../sv.html', homeLabel: 'INVARIANT, startsida', language: 'Språk', title: 'Konto · INVARIANT', back: 'Till startsidan',
      workspaceTitle: 'Dina arbetsytor finns i appen.', workspaceText: 'Gå med i ett team med dess inbjudan eller skapa en arbetsyta i INVARIANT för macOS.',
      workspaceLink: 'Utforska macOS-appen', accountLabel: 'Webbkonto', loginTitle: 'Logga in', loginText: 'Använd kontot som du skapade på den här webbplatsen.',
      registerTitle: 'Skapa ditt konto', registerText: 'Välj ett visningsnamn och ett lösenord för ditt webbkonto.',
      profileTitle: 'Ditt konto', profileText: 'Din webbsession är aktiv.',
      name: 'Visningsnamn', email: 'E-postadress', password: 'Lösenord', show: 'Visa', hide: 'Dölj',
      passwordHint: 'Använd 15 till 128 tecken. En fras fungerar bra.',
      loginAction: 'Logga in', registerAction: 'Skapa ett konto', switchPrompt: 'Ny på INVARIANT?', loginPrompt: 'Har du redan ett konto?', logout: 'Logga ut',
      checking: 'Kontrollerar anslutningen…', retry: 'Försök igen', working: 'Bearbetar…',
      unavailable: 'Kontotjänsten är inte tillgänglig på den här adressen. Webbplatsen och macOS-appen är fortfarande tillgängliga.',
      invalid_input: 'Kontrollera uppgifterna du angav.', invalid_credentials: 'Fel e-postadress eller lösenord.',
      password_length: 'Använd ett lösenord på 15 till 128 tecken.',
      signup_unavailable: 'Kontot är inte tillgängligt. Försök att logga in med adressen.', signup_disabled: 'Registreringen är stängd.',
      rate_limited: 'För många försök. Försök igen om några minuter.', invalid_origin: 'Öppna kontot från webbplatsens huvudadress.',
      signed_out: 'Du är utloggad.',
    },
  };

  const selected = new URLSearchParams(location.search).get('lang');
  const language = Object.hasOwn(copy, selected) ? selected : 'fr';
  const text = copy[language];
  const byID = id => document.getElementById(id);
  const form = byID('auth');
  const profile = byID('profile');
  const connection = byID('connection');
  const retry = byID('retry');
  const title = byID('screen-title');
  const intro = byID('screen-description');
  const name = byID('name');
  const password = byID('password');
  const toggle = byID('password-toggle');
  const submit = byID('submit');
  const switchMode = byID('switch-mode');
  const logout = byID('logout');
  const status = byID('form-status');
  let state;
  let mode = 'login';
  let busy = false;

  document.documentElement.lang = language;
  document.title = text.title;
  document.querySelectorAll('[data-text]').forEach(node => { node.textContent = text[node.dataset.text]; });
  document.querySelectorAll('[data-home]').forEach(link => { link.href = text.home; });
  document.querySelector('.wordmark').setAttribute('aria-label', text.homeLabel);
  document.querySelector('[data-languages]').setAttribute('aria-label', text.language);
  document.querySelector('[data-download]').href = `${text.home}#download`;
  document.querySelectorAll('[hreflang]').forEach(link => {
    link.removeAttribute('aria-current');
    if (link.hreflang === language) link.setAttribute('aria-current', 'page');
  });

  function notice(message = '', error = false) {
    status.hidden = !message;
    status.classList.toggle('error', error);
    status.textContent = message;
  }

  function showPassword(revealed) {
    password.type = revealed ? 'text' : 'password';
    toggle.textContent = text[revealed ? 'hide' : 'show'];
    toggle.setAttribute('aria-pressed', String(revealed));
  }

  function render(focus = false) {
    if (!state) return;
    const active = Boolean(state.account);
    const registration = mode === 'register';
    const screen = active ? 'profile' : mode;
    title.textContent = text[`${screen}Title`];
    intro.textContent = text[`${screen}Text`];
    form.hidden = active;
    profile.hidden = !active;
    connection.hidden = true;
    retry.hidden = true;
    byID('registration-switch').hidden = !state.signup;
    byID('name-field').hidden = !registration;
    name.required = registration;
    byID('password-guide').hidden = !registration;
    if (registration) password.setAttribute('aria-describedby', 'password-guide');
    else password.removeAttribute('aria-describedby');
    password.autocomplete = registration ? 'new-password' : 'current-password';
    submit.firstElementChild.textContent = text[`${mode}Action`];
    switchMode.textContent = text[registration ? 'loginAction' : 'registerAction'];
    byID('registration-switch').firstElementChild.textContent = text[registration ? 'loginPrompt' : 'switchPrompt'];
    byID('profile-name').textContent = state.account?.name ?? '';
    byID('profile-email').textContent = state.account?.email ?? '';
    if (focus) title.focus();
  }

  async function request(route, data) {
    if (!['http:', 'https:'].includes(location.protocol)) throw new Error('unavailable');
    let response;
    let value;
    try {
      response = await fetch(new URL(`api/${route}`, location.href), {
        method: data ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(9000),
        ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
      });
      value = await response.json();
    } catch {
      throw new Error('unavailable');
    }
    if (!response.ok) throw new Error(value.error || 'unavailable');
    if (typeof value.signup !== 'boolean') throw new Error('unavailable');
    return value;
  }

  async function connect() {
    connection.textContent = text.checking;
    retry.hidden = true;
    try {
      state = await request('session');
      render();
    } catch {
      connection.textContent = text.unavailable;
      retry.hidden = false;
    }
  }

  function lock(value) {
    busy = value;
    form.setAttribute('aria-busy', String(value));
    submit.disabled = value;
    switchMode.disabled = value;
    logout.disabled = value;
  }

  retry.addEventListener('click', connect);
  toggle.addEventListener('click', () => showPassword(password.type !== 'text'));
  switchMode.addEventListener('click', () => {
    if (!state?.signup) return;
    mode = mode === 'login' ? 'register' : 'login';
    showPassword(false);
    password.value = '';
    notice();
    render(true);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !state) return;
    lock(true);
    notice(text.working);
    try {
      const { name, email, password } = Object.fromEntries(new FormData(form));
      state = await request(mode, { name, email, password });
      form.reset();
      showPassword(false);
      notice();
      render(true);
    } catch (error) {
      notice(Object.hasOwn(text, error.message) ? text[error.message] : text.unavailable, true);
    } finally {
      lock(false);
    }
  });
  logout.addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    notice(text.working);
    try {
      state = await request('logout', {});
      mode = 'login';
      notice(text.signed_out);
      render(true);
    } catch {
      notice(text.unavailable, true);
    } finally {
      lock(false);
    }
  });
  showPassword(false);
  connect();
})();
