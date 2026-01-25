// server.js — FINAL STABLE VERSION
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { InputFile } = require("node-appwrite/file");
// Appwrite SDK
const {
  Client,
  Databases,
  Storage,
  ID,
  Query,
  Permission,
  Role,
} = require("node-appwrite");

/* ================= ENV ================= */
const {
  APPWRITE_ENDPOINT,
  APPWRITE_PROJECT,
  APPWRITE_API_KEY,
  DATABASE_ID,
  COLLECTION_ID,
  BUCKET_ID,
  JWT_SECRET = "car-dealer-key-2024",
} = process.env;

if (!APPWRITE_ENDPOINT || !APPWRITE_PROJECT || !APPWRITE_API_KEY) {
  console.error("❌ Missing Appwrite environment variables");
  process.exit(1);
}

/* ================= APPWRITE ================= */
const client = new Client()
  .setEndpoint(APPWRITE_ENDPOINT)
  .setProject(APPWRITE_PROJECT)
  .setKey(APPWRITE_API_KEY);

const databases = new Databases(client);
const storage = new Storage(client);

/* ================= EXPRESS ================= */
const app = express();
const PORT = process.env.PORT || 5001;

app.use(cors({   origin: "*",   methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],   allowedHeaders: ["Content-Type", "Authorization"] }));  app.options("*", cors());
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

/* ================= MULTER ================= */
const uploadsDir = process.env.VERCEL
  ? "/tmp/uploads"
  : path.join(__dirname, "uploads");

if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype?.startsWith("image/")) cb(null, true);
    else cb(new Error("Only image files allowed"));
  },
});

/* ================= AUTH ================= */
const requireAuth = (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token)
      return res.status(401).json({ success: false, error: "No token" });
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ success: false, error: "Invalid token" });
  }
};

/* ================= UPLOAD HELPER ================= */
async function uploadOneToAppwrite(filePath, fileName) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Temp file missing: ${filePath}`);
  }
  console.log("Exists:", fs.existsSync(filePath));
  console.log("Readable:", fs.statSync(filePath).isFile());
  const buffer = fs.readFileSync(filePath);

  const nodeFile = InputFile.fromPath(filePath, fileName);

  try {
    const uploaded = await storage.createFile({
      bucketId: BUCKET_ID,
      fileId: ID.unique(),
      file: nodeFile,
    });

    return {
      id: uploaded.$id,
      url: `${APPWRITE_ENDPOINT}/storage/buckets/${BUCKET_ID}/files/${uploaded.$id}/view?project=${APPWRITE_PROJECT}`,
      name: fileName,
    };
  } catch (err) {
    console.error("❌ Appwrite upload failed:");
    console.error(err?.message || err);
    throw err; // rethrow so caller knows it failed
  } finally {
    // ✅ delete ONLY here
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
}

/* ================= BASIC ================= */
app.get("/", (_, res) => {
  res.json({ message: "🚗 SML Car Rental API ACTIVE" });
});

/* ================= HEALTH ================= */
app.get("/api/health", async (_, res) => {
  try {
    await databases.listDocuments(DATABASE_ID, COLLECTION_ID, [Query.limit(1)]);
    await storage.listFiles(BUCKET_ID, [Query.limit(1)]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ================= AUTH ================= */
app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  if (username === "admin" && password === "admin123") {
    return res.json({
      success: true,
      token: jwt.sign({ username }, JWT_SECRET, { expiresIn: "24h" }),
    });
  }
  res.status(401).json({ success: false, error: "Invalid credentials" });
});

/* ================= CARS ================= */
app.get("/api/cars", async (_, res) => {
  const r = await databases.listDocuments(DATABASE_ID, COLLECTION_ID);
  res.json({ success: true, data: r.documents });
});

app.get("/api/cars/:id", async (req, res) => {
  try {
    const doc = await databases.getDocument(
      DATABASE_ID,
      COLLECTION_ID,
      req.params.id
    );
    res.json({ success: true, data: doc });
  } catch {
    res.status(404).json({ success: false, error: "Car not found" });
  }
});

app.post("/api/cars", requireAuth, async (req, res) => {
  const { images, ...safeData } = req.body;

  const doc = await databases.createDocument({
    databaseId: DATABASE_ID,
    collectionId: COLLECTION_ID,
    documentId: ID.unique(),
    data: safeData,
    permissions: [Permission.read(Role.any())],
  });
  res.json({ success: true, data: doc });
});

app.put("/api/cars/:id", requireAuth, async (req, res) => {
  const { images, ...safeData } = req.body;

  const doc = await databases.updateDocument({
    databaseId: DATABASE_ID,
    collectionId: COLLECTION_ID,
    documentId: req.params.id,
    data: safeData,
  });

  res.json({ success: true, data: doc });
});

app.delete("/api/cars/:id", requireAuth, async (req, res) => {
  await databases.deleteDocument(DATABASE_ID, COLLECTION_ID, req.params.id);
  res.json({ success: true });
});

/* ================= UPLOAD ================= */
app.post(
  "/api/upload",
  requireAuth,
  upload.single("image"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false });
    console.log("req", req.file);

    try {
      const upl = await uploadOneToAppwrite(
        req.file.path,
        req.file.originalname
      );

      res.json({ success: true, imageUrl: upl.url, id: upl.id });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

app.post(
  "/api/upload-multiple",
  requireAuth,
  upload.array("images", 10),
  async (req, res) => {
    if (!req.files?.length) {
      return res.status(400).json({ success: false, error: "No files" });
    }

    const results = [];

    for (const f of req.files) {
      try {
        const upl = await uploadOneToAppwrite(f.path, f.originalname);

        results.push({ success: true, url: upl.url, id: upl.id });
      } catch (e) {
        results.push({
          success: false,
          name: f.originalname,
          error: e.message,
        });
      }
    }

    res.json({
      success: true,
      total: results.length,
      successful: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      files: results,
    });
  }
);

/* ================= SAFETY ================= */
process.on("uncaughtException", (err) => console.error("❌ Uncaught:", err));
process.on("unhandledRejection", (err) => console.error("❌ Unhandled:", err));

/* ================= EXPORT (Vercel) ================= */
module.exports = app;

/* ================= START (Local only) ================= */
if (require.main === module) {
  app.listen(PORT, () => {
    console.log("=================================");
    console.log("🚗 SML Car Rental API RUNNING");
    console.log(`🌐 http://localhost:${PORT}`);
    console.log("=================================");
  });
}
