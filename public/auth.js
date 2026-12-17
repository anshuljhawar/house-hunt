// Signing in, which the site asks for after the free house searches. It uses Firebase
// Auth (Google, or a sign-in link sent by email). The Firebase code is only downloaded
// for visitors who sign in, so everyone else loads nothing extra.
const Auth = (() => {
  const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
  const SIGNED_IN = "hh.signedIn", EMAIL = "hh.signinEmail";
  let config = null, auth = null, starting = null, firstState = null, listener = () => {};

  const remember = (key, value) => { try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* unavailable */ } };
  const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

  function load(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("couldn't load the sign-in service. Check your connection and try again."));
      document.head.append(s);
    });
  }

  function start() {
    if (!config) return Promise.reject(new Error("sign-in isn't set up on this site"));
    starting ||= (async () => {
      await load(`${SDK}firebase-app-compat.js`);
      await load(`${SDK}firebase-auth-compat.js`);
      firebase.initializeApp(config);
      auth = firebase.auth();
      firstState = new Promise((resolve) => {
        auth.onAuthStateChanged((user) => {
          remember(SIGNED_IN, user ? "1" : null);
          listener(user);
          resolve();
        });
      });
      await firstState;
    })();
    starting.catch(() => { starting = null; });
    return starting;
  }

  // Coming back from the emailed link: finish signing in, then tidy the address bar.
  async function finishEmailLink() {
    if (!auth.isSignInWithEmailLink(location.href)) return;
    const email = recall(EMAIL) || window.prompt("To finish signing in, type the email address the link was sent to:");
    if (!email) return;
    try {
      await auth.signInWithEmailLink(email.trim(), location.href);
      remember(EMAIL, null);
    } finally {
      history.replaceState(null, "", location.pathname);
    }
  }

  const isEmailLink = () => /[?&](oobCode|mode=signIn)/.test(location.search);

  return {
    get enabled() { return Boolean(config); },

    // Called once at start-up with the Worker's Firebase settings (or null when sign-in is off).
    async init(settings, onChange) {
      config = settings;
      listener = onChange;
      if (!config) return;
      if (recall(SIGNED_IN) || isEmailLink()) {
        await start();
        await finishEmailLink();
      }
    },

    // The signed-in user's ID token for the Worker, or null.
    async token() {
      if (!starting) return null;
      try { await starting; } catch { return null; }
      return auth.currentUser ? auth.currentUser.getIdToken() : null;
    },

    user: () => (auth ? auth.currentUser : null),

    async google() {
      await start();
      await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    },

    async emailLink(email) {
      await start();
      await auth.sendSignInLinkToEmail(email, { url: `${location.origin}/`, handleCodeInApp: true });
      remember(EMAIL, email);
    },

    async signOut() {
      if (auth) await auth.signOut();
    },
  };
})();
