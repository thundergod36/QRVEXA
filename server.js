const express = require("express");
const { GoogleGenAI } = require("@google/genai");
require("dotenv").config();
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.post("/api/chat", async (req, res) => {
  try {
    const { message } = req.body;

    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message required" });
    }

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: message,
    });

    res.json({ reply: response.text });
  } catch (error) {
    console.error("Gemini error:", error.message);
    res.status(500).json({ error: "AI request failed" });
  }
});

app.listen(PORT, () => {
  console.log(`QRVEXA running at http://localhost:${PORT}`);
});