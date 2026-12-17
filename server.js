const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const YTDlpWrap = require("yt-dlp-wrap").default;

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const binPath = path.join(__dirname, "yt-dlp");
const ytDlpWrap = new YTDlpWrap();

async function ensureYtDlp() {
  if (!fs.existsSync(binPath)) {
    console.log("Downloading yt-dlp binary...");
    await YTDlpWrap.downloadFromGithub(binPath);
    fs.chmodSync(binPath, 0o755);
  }
  ytDlpWrap.setBinaryPath(binPath);
}

ensureYtDlp().catch(console.error);

function sanitizeFilename(name, fallback) {
  const clean = (name || fallback).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 60);
  return clean || fallback;
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

app.get("/", (req, res) => {
  res.json({ status: "online", service: "SaveClip API" });
});

// 1. Video info + qualities
app.get("/info", async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: "Missing url parameter" });

  try {
    await ensureYtDlp();
    const raw = await ytDlpWrap.execPromise([
      url,
      "--dump-single-json",
      "--no-warnings",
      "--no-check-certificates",
      "--user-agent",
      UA
    ]);

    const info = JSON.parse(raw);

    const qualities = [
      { id: "best", label: "Best Quality (MP4)", ext: "mp4" },
      { id: "1080", label: "1080p Full HD (MP4)", ext: "mp4" },
      { id: "720", label: "720p HD (MP4)", ext: "mp4" },
      { id: "480", label: "480p SD (MP4)", ext: "mp4" }
    ];

    res.json({
      title: info.title || "Social Media Video",
      thumbnail: info.thumbnail || "",
      duration: info.duration || 0,
      qualities,
      has_mp3: true
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch video info", details: err.message });
  }
});

// 2. Direct video download -> Downloads folder
app.get("/download", async (req, res) => {
  const { url, quality = "best", name = "video.mp4" } = req.query;
  if (!url) return res.status(400).send("Missing url parameter");

  try {
    await ensureYtDlp();
    const baseName = sanitizeFilename(name, "saveclip_video").replace(/\.mp4$/i, "");
    const fileName = `${baseName}.mp4`;

    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    let formatSelector = "best[ext=mp4]/best";
    if (quality === "1080") {
      formatSelector = "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080]/best";
    } else if (quality === "720") {
      formatSelector = "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]/best";
    } else if (quality === "480") {
      formatSelector = "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480]/best";
    }

    const proc = spawn(binPath, [
      url,
      "-f",
      formatSelector,
      "--merge-output-format",
      "mp4",
      "-o",
      "-",
      "--no-warnings",
      "--no-check-certificates",
      "--user-agent",
      UA
    ]);

    proc.stdout.pipe(res);
    proc.stderr.on("data", (d) => console.error("yt-dlp stderr:", d.toString()));
    req.on("close", () => proc.kill("SIGKILL"));
  } catch (err) {
    if (!res.headersSent) res.status(500).send("Download failed: " + err.message);
  }
});

// 3. Direct MP3 / audio download -> Downloads folder
app.get("/mp3", async (req, res) => {
  const { url, name = "audio.mp3" } = req.query;
  if (!url) return res.status(400).send("Missing url parameter");

  try {
    await ensureYtDlp();
    const baseName = sanitizeFilename(name, "saveclip_audio").replace(/\.mp3$/i, "");
    const fileName = `${baseName}.mp3`;

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    const proc = spawn(binPath, [
      url,
      "-f",
      "bestaudio/best",
      "-o",
      "-",
      "--no-warnings",
      "--no-check-certificates",
      "--user-agent",
      UA
    ]);

    proc.stdout.pipe(res);
    proc.stderr.on("data", (d) => console.error("yt-dlp mp3 stderr:", d.toString()));
    req.on("close", () => proc.kill("SIGKILL"));
  } catch (err) {
    if (!res.headersSent) res.status(500).send("MP3 download failed: " + err.message);
  }
});

app.listen(PORT, () => {
  console.log(`SaveClip API running on port ${PORT}`);
});
