const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { Jimp } = require("jimp");
const express = require("express");
const pino = require("pino");

const app = express();
const PORT = process.env.PORT || 3000;
app.get("/", (req, res) => res.send("Bot WA AI + Stiker Aktif!"));
app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({
  model: "gemini-3.5-flash-lite",
  systemInstruction:
    "Kamu adalah asisten AI WhatsApp yang ramah, santai, cerdas, dan membalas pesan dengan bahasa Indonesia sehari-hari yang singkat dan natural.",
});

let pairingRequested = false;

// Menyimpan riwayat obrolan secara terpisah untuk masing-masing pengirim
const chatSessions = new Map();

async function makeStickerBuffer(buffer) {
  const image = await Jimp.read(buffer);
  image.contain({ w: 512, h: 512 });
  return await image.getBuffer("image/webp");
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState("auth_info");
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    browser: ["Ubuntu", "Chrome", "20.0.04"],
  });

  if (!sock.authState.creds.registered && !pairingRequested) {
    const phoneNumber = process.env.PHONE_NUMBER;
    if (phoneNumber) {
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const cleanNumber = phoneNumber.replace(/[^0-9]/g, "");
          const code = await sock.requestPairingCode(cleanNumber);
          console.log("========================================");
          console.log("KODE PAIRING WHATSAPP KAMU:", code);
          console.log("========================================");
        } catch (err) {
          console.error("Gagal meminta kode pairing:", err);
        }
      }, 5000);
    } else {
      console.log("PERINGATAN: Variabel PHONE_NUMBER belum diisi!");
    }
  }

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        console.log("Sesi logout. Hapus folder auth_info lalu restart.");
      } else if (sock.authState.creds.registered) {
        startBot();
      } else {
        console.log("Koneksi pairing ditutup. Tekan tombol Restart jika kode belum sempat dimasukkan.");
      }
    } else if (connection === "open") {
      console.log("Berhasil terhubung ke WhatsApp!");
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    if (from === "status@broadcast" || from.endsWith("@g.us")) return;

    const messageType = Object.keys(msg.message)[0];
    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      msg.message.imageMessage?.caption ||
      "";

    try {
      // Fitur Stiker
      if (
        messageType === "imageMessage" &&
        text.toLowerCase().includes("!stiker")
      ) {
        const buffer = await downloadMediaMessage(msg, "buffer", {});
        const stickerBuffer = await makeStickerBuffer(buffer);
        await sock.sendMessage(from, { sticker: stickerBuffer }, { quoted: msg });
        return;
      }

      // Perintah Reset Ingatan Obrolan
      if (text.trim().toLowerCase() === "!reset") {
        chatSessions.delete(from);
        await sock.sendMessage(
          from,
          { text: "Ingatan obrolan sudah di-reset! Silakan mulai topik baru." },
          { quoted: msg }
        );
        return;
      }

      // Fitur Chat AI dengan Riwayat Obrolan
      if (text.trim().length > 0) {
        if (!chatSessions.has(from)) {
          chatSessions.set(from, model.startChat({ history: [] }));
        }

        const chat = chatSessions.get(from);
        const result = await chat.sendMessage(text);
        const reply = result.response.text();

        await sock.sendMessage(from, { text: reply }, { quoted: msg });
      }
    } catch (error) {
      console.error("Error memproses pesan:", error);
    }
  });
}

startBot();
