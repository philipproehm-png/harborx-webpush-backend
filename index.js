/*
 * HarborX Web Push - Backend
 * Speichert Subscriptions (als JSON-Datei - fuer Produktivbetrieb durch eine
 * echte Datenbank ersetzen, z.B. Postgres, MongoDB, HubSpot Custom Object)
 * und versendet Push-Nachrichten an alle gespeicherten Abos.
 *
 * Start lokal:   node index.js
 * ENV noetig:    VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, NOTIFY_SECRET
 */

const express = require("express");
const cors = require("cors");
const webpush = require("web-push");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json());

const DB_FILE = path.join(__dirname, "subscriptions.json");

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:info@harborx.de";
const NOTIFY_SECRET = process.env.NOTIFY_SECRET || "change-me";

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.error("FEHLER: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY nicht gesetzt (siehe README.md).");
    process.exit(1);
}

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

function loadSubs() {
    if (!fs.existsSync(DB_FILE)) return [];
    try {
          return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    } catch {
          return [];
    }
}

function saveSubs(subs) {
    fs.writeFileSync(DB_FILE, JSON.stringify(subs, null, 2));
}

app.get("/", (req, res) => res.send("HarborX Push Backend laeuft."));

app.post("/subscribe", (req, res) => {
    const { subscription, page, lang } = req.body || {};
    if (!subscription || !subscription.endpoint) {
          return res.status(400).json({ error: "Ungueltige Subscription." });
    }

           const subs = loadSubs();
    const exists = subs.some((s) => s.subscription.endpoint === subscription.endpoint);
    if (!exists) {
          subs.push({ subscription, page, lang, createdAt: new Date().toISOString() });
          saveSubs(subs);
    }
    res.status(201).json({ ok: true, total: subs.length });
});

app.post("/unsubscribe", (req, res) => {
    const { endpoint } = req.body || {};
    const subs = loadSubs().filter((s) => s.subscription.endpoint !== endpoint);
    saveSubs(subs);
    res.json({ ok: true, total: subs.length });
});

app.post("/notify", async (req, res) => {
    if (req.headers["x-notify-secret"] !== NOTIFY_SECRET) {
          return res.status(401).json({ error: "Unauthorized" });
    }

           const { title, body, url, icon, tag, translations } = req.body || {};

           if (!translations && (!title || !body)) {
                 return res
                   .status(400)
                   .json({ error: "Entweder title+body ODER translations ist Pflicht." });
           }

           const payload = JSON.stringify({ title, body, url, icon, tag, translations });
    const subs = loadSubs();
    let sent = 0;
    let removed = 0;

           const results = await Promise.allSettled(
                 subs.map((entry) => webpush.sendNotification(entry.subscription, payload))
               );

           const stillValid = subs.filter((entry, i) => {
                 const result = results[i];
                 if (result.status === "fulfilled") {
                         sent++;
                         return true;
                 }
                 const statusCode = result.reason && result.reason.statusCode;
                 if (statusCode === 404 || statusCode === 410) {
                         removed++;
                         return false;
                 }
                 console.error("Push-Fehler:", result.reason && result.reason.message);
                 return true;
           });

           if (removed > 0) saveSubs(stillValid);

           res.json({ ok: true, sent, removed, totalSubscribers: stillValid.length });
});

app.get("/stats", (req, res) => {
    res.json({ totalSubscribers: loadSubs().length });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`HarborX Push Backend laeuft auf Port ${PORT}`));
