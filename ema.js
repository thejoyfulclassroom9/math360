// ============================================================
//  ema.js — base commune de l'écran TBI (index.html) et de la
//  télécommande (cell.html). Firebase + horaire + prénoms.
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase, ref, onValue, set, update, remove, get, push,
  query, orderByKey, startAt, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ------------------------------------------------------------
// 1) À REMPLIR : collé depuis la console Firebase (voir le guide)
// ------------------------------------------------------------
export const firebaseConfig = {
  apiKey: "AIzaSyCNwB0qeghtXaSZP2YdMQ79u1QWZYQB6zk",
  authDomain: "ema-classe.firebaseapp.com",
  databaseURL: "https://ema-classe-default-rtdb.firebaseio.com",
  projectId: "ema-classe",
  storageBucket: "ema-classe.firebasestorage.app",
  messagingSenderId: "102140561826",
  appId: "1:102140561826:web:ceecb77a859c0f454acafb"
};

export const configOK = !String(firebaseConfig.apiKey).includes("COLLER_ICI");

let app = null, auth = null, db = null;
if (configOK) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getDatabase(app);
}
export { auth, db, ref, onValue, set, update, remove, get, push, query, orderByKey, startAt, serverTimestamp };

const ROOT = "math360";
export const r = (path = "") => ref(db, path ? `${ROOT}/${path}` : ROOT);

export function connexion() {
  return signInWithPopup(auth, new GoogleAuthProvider());
}
export function deconnexion() { return signOut(auth); }
export function surAuth(cb) {
  if (!configOK) { cb(null); return; }
  onAuthStateChanged(auth, cb);
}

// ------------------------------------------------------------
// 2) Horaire : périodes de 30 min et blocs Math 360 du cycle
// ------------------------------------------------------------
export const PERIODES = {
  1: ["09:10", "09:40"], 2: ["09:40", "10:10"], 3: ["10:10", "10:40"],
  4: ["11:00", "11:30"], 5: ["11:30", "12:00"],
  6: ["13:10", "13:40"], 7: ["13:40", "14:10"], 8: ["14:10", "14:40"],
  9: ["15:00", "15:30"], 10: ["15:30", "16:00"]
};

// Jour du cycle -> périodes où il y a Math 360 (d'après l'horaire officiel 2026-2027)
export const MATH360 = {
  1: [2, 3, 4, 5], 2: [6, 7, 8, 10], 3: [1, 3, 9, 10], 4: [3, 5, 6, 7], 5: [1, 2, 5, 9],
  6: [2, 4, 10], 7: [3, 7, 9, 10], 8: [3, 4, 5, 9], 9: [1, 6, 9, 10], 10: [1, 4, 5, 9]
};

const JOURS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];

export function isoDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function minutesDe(hhmm) { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; }

// Semaine 1 ou 2, à partir d'un lundi de référence (= semaine 1)
export function semaine(d, lundiRef) {
  const ref0 = new Date(lundiRef + "T12:00:00");
  const jour = new Date(d); jour.setHours(12, 0, 0, 0);
  const semaines = Math.floor(Math.round((jour - ref0) / 86400000) / 7);
  return ((semaines % 2) + 2) % 2 === 0 ? 1 : 2;
}

// Jour du cycle (1 à 10), ou null la fin de semaine
export function jourCycle(d, lundiRef) {
  const wd = d.getDay();
  if (wd === 0 || wd === 6) return null;
  return (semaine(d, lundiRef) - 1) * 5 + wd;
}

// Période en cours. Pendant une pause (récré, dîner), on prend la prochaine
// période si elle commence dans 20 min ou moins. Décalage de 3 min pour que
// les élèves qui arrivent juste avant la cloche comptent pour la bonne période.
export function periodeAuto(d = new Date()) {
  const t = d.getHours() * 60 + d.getMinutes() + 3;
  for (const [p, [a, b]] of Object.entries(PERIODES)) {
    if (t >= minutesDe(a) && t < minutesDe(b)) return Number(p);
  }
  for (const [p, [a]] of Object.entries(PERIODES)) {
    const debut = minutesDe(a);
    if (debut > t && debut - t <= 20) return Number(p);
  }
  return null;
}

export function libelleJour(d) { return `${JOURS[d.getDay()]} ${d.getDate()}`; }

// Créneau courant { date, jour, p, math360 } — tient compte d'un forçage fait au cell
export function creneau(lundiRef, forcage) {
  const now = new Date();
  const date = isoDate(now);
  const jour = jourCycle(now, lundiRef);
  let p = periodeAuto(now);
  if (forcage && forcage.date === date && forcage.p) p = Number(forcage.p);
  const math360 = !!(jour && p && MATH360[jour].includes(p));
  return { date, jour, p, math360 };
}

export const cleCreneau = (c) => `${c.date}/P${c.p}`;

// Élèves attendus pour un créneau :
//  - la liste officielle (confirmée au cell) si elle existe;
//  - sinon, les présents de la dernière fois où ce même bloc (jour du cycle + période) a eu lieu.
// hist = { "AAAA-MM-JJ": { "P3": { "312": ts, ... } } }
export function attendus(c, hist, listes, lundiRef) {
  if (!c.jour || !c.p) return { nums: [], source: "aucune" };
  const off = listes && listes[`J${c.jour}P${c.p}`];
  if (off && Object.keys(off).length) return { nums: Object.keys(off).sort(), source: "officielle" };
  const dates = Object.keys(hist || {}).filter((d) => d < c.date).sort().reverse();
  for (const d of dates) {
    const pres = hist[d] && hist[d][`P${c.p}`];
    if (pres && jourCycle(new Date(d + "T12:00:00"), lundiRef) === c.jour) {
      return { nums: Object.keys(pres).sort(), source: d };
    }
  }
  return { nums: [], source: "aucune" };
}

export function ilYaJours(n) { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); }

// ------------------------------------------------------------
// 3) Prénoms : importés d'un fichier, gardés SEULEMENT sur l'appareil
// ------------------------------------------------------------
const CLE_PRENOMS = "ema_prenoms_v1";

export function lirePrenoms() {
  try { return JSON.parse(localStorage.getItem(CLE_PRENOMS)) || {}; } catch { return {}; }
}

// Accepte une ligne par élève : "312 Prénom", "312;Prénom", "312,Prénom" ou "312<tab>Prénom"
export function analyserPrenoms(texte) {
  const res = {};
  for (const ligne of texte.split(/\r?\n/)) {
    const m = ligne.trim().match(/^(\d{3})\s*[;,\t ]\s*(.+)$/);
    if (m) res[m[1]] = m[2].trim();
  }
  return res;
}

export function enregistrerPrenoms(obj) {
  try { localStorage.setItem(CLE_PRENOMS, JSON.stringify(obj)); return true; } catch { return false; }
}

export const niveauDe = (num) => Number(String(num)[0]); // 3XX -> 3e, etc.
export const nom = (prenoms, num) => prenoms[num] || `#${num}`;

// ------------------------------------------------------------
// 4) Valeurs par défaut
// ------------------------------------------------------------
export const LUNDI_REF_DEFAUT = "2026-08-31";

export const PLACES_DEFAUT = [
  ...Array.from({ length: 11 }, (_, i) => `Pupitre ${i + 1}`),
  "Table haute double", "Table haute 1", "Table haute 2", "Table en U", "Table en L",
  "Bistro", "Table basse 1", "Table basse 2", "Table basse 3",
  "Table A", "Table B", "Table C"
];

// Polices proposées pour les prénoms au TBI (Google Fonts, accents inclus)
export const POLICES_PRENOMS = {
  yuji: { nom: "Yuji Syuku (pinceau)", css: "'Yuji Syuku', serif", gf: "Yuji+Syuku" },
  shojumaru: { nom: "Shojumaru (style japonais)", css: "'Shojumaru', serif", gf: "Shojumaru" },
  boku: { nom: "Yuji Boku (pinceau épais)", css: "'Yuji Boku', serif", gf: "Yuji+Boku" },
  maru: { nom: "Zen Maru Gothic (actuelle)", css: "'Zen Maru Gothic', sans-serif", gf: null }
};
export const POLICE_DEFAUT = "shojumaru";

export const MESSAGES_CASTOR = [
  "Bonne journée!", "Content de te voir!", "Prêt pour un défi?",
  "Aujourd'hui, tu vas apprendre quelque chose de nouveau.",
  "Tu es capable!", "Une erreur, c'est une occasion d'apprendre.",
  "Bienvenue dans la tanière des maths!", "Ton cerveau est un muscle : on l'entraîne!",
  "Respire, souris, et on y va!", "Les castors construisent un barrage une branche à la fois.",
  "Merci d'être là!", "Je crois en toi!", "Aujourd'hui, on vise l'autonomie!",
  "Pose des questions : c'est comme ça qu'on grandit.", "Fais de ton mieux, c'est déjà beaucoup!",
  "Prêt? Partez, calculez!", "Bon retour parmi nous!", "On va avoir du plaisir aujourd'hui!",
  "Ta persévérance fait la différence.", "Un pas à la fois, comme un castor!"
];

export const NIP_DEFAUT = "0360";

// Comportements (id stable, emoji, libellé court pour le bouton, texte complet)
export const DESIRABLES = [
  { id: "d1", e: "🗃️", c: "Bac bien rangé", t: "Bien ranger son bac" },
  { id: "d2", e: "📍", c: "Bonne place", t: "Choisir une bonne place pour travailler" },
  { id: "d3", e: "🤝", c: "Aide un camarade", t: "Aider un(e) camarade de classe" },
  { id: "d4", e: "🥤", c: "Bon usage des verres", t: "Utiliser correctement les verres pour demander de l'aide" },
  { id: "d5", e: "🔉", c: "Bon ton de voix", t: "Avoir un ton de voix approprié" },
  { id: "d6", e: "⏰", c: "Ponctuel", t: "Être ponctuel" },
  { id: "d7", e: "🧹", c: "Aide pour la classe", t: "Aider à faire quelque chose pour la classe" },
  { id: "d8", e: "🚪", c: "Portes bleue/rouge", t: "Entrer par la porte bleue et attendre l'enseignant; sortir par la porte rouge" },
  { id: "d9", e: "🧮", c: "Soin du matériel", t: "Utiliser correctement le matériel de mathématique et en prendre soin" },
  { id: "d10", e: "🦫", c: "Autonomie", t: "Faire preuve d'autonomie" },
  { id: "d11", e: "📝", c: "Bon endroit d'éval", t: "Utiliser les endroits prévus pour faire son évaluation" }
];
export const INDESIRABLES = [
  { id: "i1", e: "🥤", c: "Lance des verres", t: "Lancer des verres" },
  { id: "i2", e: "🚷", c: "Sort sans permission", t: "Sortir de la classe sans autorisation" },
  { id: "i3", e: "📢", c: "Parle trop fort", t: "Parler trop fort" },
  { id: "i4", e: "💤", c: "Ne travaille pas", t: "Ne pas travailler" },
  { id: "i5", e: "🗃️", c: "Bac pas rangé", t: "Ne pas ranger son bac" },
  { id: "i6", e: "🚶", c: "Se lève sans raison", t: "Se lever sans raison" },
  { id: "i7", e: "😣", c: "Dérange un camarade", t: "Déranger un(e) camarade de classe" },
  { id: "i8", e: "🔧", c: "Mauvais usage matériel", t: "Utiliser incorrectement du matériel de classe" },
  { id: "i9", e: "🙅", c: "Refuse de changer de place", t: "Refuser un changement de place" },
  { id: "i10", e: "🪑", c: "Plus d'une chaise", t: "Utiliser plus d'une chaise ou d'un banc à la fois" },
  { id: "i11", e: "💻", c: "Mauvais usage de l'ordi", t: "Utiliser incorrectement son ordinateur" }
];
export const COMP = Object.fromEntries([...DESIRABLES, ...INDESIRABLES].map((x) => [x.id, x]));

// ------------------------------------------------------------
// 5) Portail ÉMA (Apps Script) : billets
// ------------------------------------------------------------
export const PORTAIL_URL_DEFAUT =
  "https://script.google.com/macros/s/AKfycbyxVpgkzkwHmz1nH80SljjPJ1fe6kfzoZaVMC_vlCwfJsPSxbk_VPe_KhFMmsNMMEipMQ/exec";

// Corps en texte simple : pas de requête préalable (CORS) avec Apps Script
export async function portail(url, cle, action, donnees = {}) {
  const rep = await fetch(url, { method: "POST", body: JSON.stringify({ cle, action, ...donnees }) });
  const json = await rep.json();
  if (!json.ok) throw new Error(json.erreur || "Erreur du Portail");
  return json;
}

// Tirage au hasard (crypto) de n éléments
export function tirer(liste, n) {
  const a = liste.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[r]] = [a[r], a[i]];
  }
  return a.slice(0, Math.max(0, n));
}