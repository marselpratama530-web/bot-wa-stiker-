const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
} = require("@whiskeysockets/baileys");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { Sticker, StickerTypes } = require("wa-sticker-formatter");
const express = require("express");
const pino = require("pino");

const app = express();
const PORT = process.env.PORT || 3000;
app.get("/", (req, res) => res.send("Bot WA AI + Stiker Aktif!"));
app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({
  model: "gemini-2.5-flash",
  systemInstruction:
    "Kamu adalah asisten AI WhatsApp yang ramah, santai, cerdas, dan membalas pesan dengan bahasa Indonesia sehari-hari yang singkat dan natural.",
});

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState("auth_info");

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    browser: ["Ubuntu", "Chrome", "20.0.04"],
  });

  if (!sock.authState.creds.registered) {
    const phoneNumber = process.env.PHONE_NUMBER;
    if (phoneNumber) {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phoneNumber.trim());
          console.log("========================================");
          console.log("KODE PAIRING WHATSAPP KAMU:", code);
          console.log("========================================");
        } catch (err) {
          console.error("Gagal meminta kode pairing:", err);
        }
      }, 4000);
    } else {
      console.log("PERINGATAN: Variabel PHONE_NUMBER belum diisi di Render!");
    }
  }

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "close") {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) startBot();
    } else if (connection === "open") {
      console.log("Berhasil terhubung ke WhatsApp!");
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    if (from.endsWith("@g.us")) return;

    const messageType = Object.keys(msg.message)[0];
    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      msg.message.imageMessage?.caption ||
      "";

    try {
      // 1. FITUR UBAH GAMBAR JADI STIKER
      if (
        messageType === "imageMessage" &&
        text.toLowerCase().includes("!stiker")
      ) {
        const buffer = await downloadMediaMessage(msg, "buffer", {});
        const sticker = new Sticker(buffer, {
          pack: "Bot Stiker AI",
          author: "Gemini WA",
          type: StickerTypes.FULL,
          quality: 70,
        });
        const stickerBuffer = await sticker.toBuffer();
        await sock.sendMessage(from, { sticker: stickerBuffer }, { quoted: msg });
        return;
      }

      // 2. FITUR BALAS CHAT PAKAI GEMINI AI
      if (text.trim().length > 0) {
        const result = await model.generateContent(text);
        const reply = result.response.text();
        await sock.sendMessage(from, { text: reply }, { quoted: msg });
      }
    } catch (error) {
      console.error("Error memproses pesan:", error);
    }
  });
}

startBot();
