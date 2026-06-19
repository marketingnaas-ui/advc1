import express from 'express';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { initializeApp as initializeFirebaseApp, getApps, type FirebaseApp } from 'firebase/app';
import { doc, getDoc, getFirestore, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { getDownloadURL, getStorage, ref, uploadBytes, type FirebaseStorage } from 'firebase/storage';
import { INITIAL_ADV, SETTINGS_DEFAULT } from './src/lib/data';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const HMR_PORT = Number(process.env.VITE_HMR_PORT || PORT + 10000);
const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'app-state.json');
const STORE_DIR = path.join(DATA_DIR, 'store');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

// Enable large JSON bodies for base64 image uploads
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ limit: '20mb', extended: true }));

type PersistedState = {
  advances: typeof INITIAL_ADV;
  settings: typeof SETTINGS_DEFAULT;
};

type StoredFileRecord = {
  id: string;
  fileName: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  relatedId?: string;
  relatedType?: string;
  source?: string;
  createdAt: string;
  url: string;
  isImage: boolean;
  storagePath?: string;
};

const DEFAULT_STATE: PersistedState = {
  advances: INITIAL_ADV,
  settings: SETTINGS_DEFAULT
};

type FirebaseResources = {
  app: FirebaseApp;
  db: Firestore;
  storage: FirebaseStorage;
};

const FIREBASE_CONFIG = {
  apiKey: process.env.FIREBASE_API_KEY || '',
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.FIREBASE_PROJECT_ID || '',
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.FIREBASE_APP_ID || '',
  measurementId: process.env.FIREBASE_MEASUREMENT_ID || ''
};

let firebaseResources: FirebaseResources | null = null;
let firebaseLastError = '';
let firebaseRetryAfter = 0;

function isFirebaseConfigured() {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.appId && FIREBASE_CONFIG.storageBucket);
}

function getFirebaseResources() {
  if (!isFirebaseConfigured()) return null;
  if (firebaseLastError && Date.now() < firebaseRetryAfter) return null;
  if (!firebaseResources) {
    const app = getApps().length > 0 ? getApps()[0] : initializeFirebaseApp(FIREBASE_CONFIG);
    firebaseResources = {
      app,
      db: getFirestore(app),
      storage: getStorage(app)
    };
  }
  return firebaseResources;
}

function sanitizeForFirestore<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function markFirebaseError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  firebaseLastError = message;
  firebaseRetryAfter = Date.now() + 60_000;
  console.warn(`Firebase persistence unavailable, using local persistent store: ${message}`);
}

async function withFirebaseTimeout<T>(operation: Promise<T>, label: string, timeoutMs = 4_000): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function firebaseStoreDoc(key: string) {
  const resources = getFirebaseResources();
  if (!resources) return null;
  const safeKey = key.replace(/[^a-z0-9_-]/gi, '_');
  return doc(resources.db, 'clearadvanceStores', safeKey);
}

function firebaseStateDoc() {
  const resources = getFirebaseResources();
  if (!resources) return null;
  return doc(resources.db, 'clearadvanceApp', 'state');
}

function ensureDatabase() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_STATE, null, 2), 'utf8');
  }
}

function storeFile(key: string) {
  const safeKey = key.replace(/[^a-z0-9_-]/gi, '_');
  return path.join(STORE_DIR, `${safeKey}.json`);
}

function readLocalStore<T>(key: string, fallback: T): T {
  ensureDatabase();
  const file = storeFile(key);
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeLocalStore<T>(key: string, value: T): T {
  ensureDatabase();
  fs.writeFileSync(storeFile(key), JSON.stringify(value, null, 2), 'utf8');
  return value;
}

function readLocalState(): PersistedState {
  ensureDatabase();
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    advances: Array.isArray(parsed.advances) ? parsed.advances : DEFAULT_STATE.advances,
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : DEFAULT_STATE.settings
  };
}

function writeLocalState(nextState: Partial<PersistedState>) {
  const current = readLocalState();
  const safeState: PersistedState = {
    advances: Array.isArray(nextState.advances) ? nextState.advances : current.advances,
    settings: nextState.settings && typeof nextState.settings === 'object' ? nextState.settings : current.settings
  };
  fs.writeFileSync(DB_FILE, JSON.stringify(safeState, null, 2), 'utf8');
  return safeState;
}

async function readStore<T>(key: string, fallback: T): Promise<T> {
  const storeDoc = firebaseStoreDoc(key);
  if (!storeDoc) return readLocalStore(key, fallback);

  try {
    const snapshot = await withFirebaseTimeout(getDoc(storeDoc), `Firestore read store ${key}`);
    if (snapshot.exists()) {
      firebaseLastError = '';
      const data = snapshot.data();
      return (Array.isArray(data.records) ? data.records : fallback) as T;
    }

    const seed = readLocalStore(key, fallback);
    await withFirebaseTimeout(setDoc(storeDoc, {
      records: sanitizeForFirestore(seed),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }), `Firestore seed store ${key}`);
    firebaseLastError = '';
    return seed;
  } catch (error) {
    markFirebaseError(error);
    return readLocalStore(key, fallback);
  }
}

async function writeStore<T>(key: string, value: T): Promise<T> {
  const storeDoc = firebaseStoreDoc(key);
  if (!storeDoc) return writeLocalStore(key, value);

  try {
    await withFirebaseTimeout(setDoc(storeDoc, {
      records: sanitizeForFirestore(value),
      updatedAt: serverTimestamp()
    }, { merge: true }), `Firestore write store ${key}`);
    firebaseLastError = '';
  } catch (error) {
    markFirebaseError(error);
  }
  writeLocalStore(key, value);
  return value;
}

async function readState(): Promise<PersistedState> {
  const stateDoc = firebaseStateDoc();
  if (!stateDoc) return readLocalState();

  try {
    const snapshot = await withFirebaseTimeout(getDoc(stateDoc), 'Firestore read app state');
    if (snapshot.exists()) {
      firebaseLastError = '';
      const data = snapshot.data();
      const state = {
        advances: Array.isArray(data.advances) ? data.advances : DEFAULT_STATE.advances,
        settings: data.settings && typeof data.settings === 'object' ? data.settings : DEFAULT_STATE.settings
      } as PersistedState;
      writeLocalState(state);
      return state;
    }

    const seed = readLocalState();
    await withFirebaseTimeout(setDoc(stateDoc, {
      ...sanitizeForFirestore(seed),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }), 'Firestore seed app state');
    firebaseLastError = '';
    return seed;
  } catch (error) {
    markFirebaseError(error);
    return readLocalState();
  }
}

async function writeState(nextState: Partial<PersistedState>): Promise<PersistedState> {
  const current = await readState();
  const safeState: PersistedState = {
    advances: Array.isArray(nextState.advances) ? nextState.advances : current.advances,
    settings: nextState.settings && typeof nextState.settings === 'object' ? nextState.settings : current.settings
  };
  const stateDoc = firebaseStateDoc();
  if (stateDoc) {
    try {
      await withFirebaseTimeout(setDoc(stateDoc, {
        ...sanitizeForFirestore(safeState),
        updatedAt: serverTimestamp()
      }, { merge: true }), 'Firestore write app state');
      firebaseLastError = '';
    } catch (error) {
      markFirebaseError(error);
    }
  }
  writeLocalState(safeState);
  return safeState;
}

function csvEscape(value: unknown) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

function recordsToCsv(headers: string[], rows: Record<string, unknown>[]) {
  return '\uFEFF' + [
    headers.map(csvEscape).join(','),
    ...rows.map(row => headers.map(header => csvEscape(row[header])).join(','))
  ].join('\n');
}

function advancesToCsv(advances: PersistedState['advances']) {
  const headers = ['id', 'status', 'employee', 'department', 'project', 'requestDate', 'dueDate', 'amount', 'approvedAmount', 'clearedAmount'];
  const lines = [
    headers.map(csvEscape).join(','),
    ...advances.map((advance) => [
      advance.id,
      advance.status,
      advance.empName,
      advance.empDept,
      advance.pName,
      advance.reqDate,
      advance.dueDate,
      advance.amount,
      advance.appAmount,
      advance.clrAmount
    ].map(csvEscape).join(','))
  ];
  return '\uFEFF' + lines.join('\n');
}

function safeFileName(fileName: string) {
  const base = path.basename(fileName || 'attachment.bin');
  return base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 180) || 'attachment.bin';
}

function fileExtFromMime(mimeType: string) {
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  if (mimeType === 'image/gif') return '.gif';
  if (mimeType === 'text/csv') return '.csv';
  if (mimeType.includes('spreadsheet')) return '.xlsx';
  if (mimeType.includes('wordprocessingml')) return '.docx';
  if (mimeType.startsWith('image/')) return '.jpg';
  return '.bin';
}

function decodeUpload(body: any) {
  const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
  const dataUrlMatch = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  const mimeType = String(body?.mimeType || dataUrlMatch?.[1] || 'application/octet-stream');
  const base64Data = String(body?.base64Data || dataUrlMatch?.[2] || '');
  if (!base64Data) throw new Error('Missing base64 upload payload');
  return { mimeType, buffer: Buffer.from(base64Data, 'base64') };
}

// Shared lazy-loaded Gemini AI client
let aiInstance: GoogleGenAI | null = null;
function getGeminiClient() {
  if (!aiInstance) {
    const key = process.env.GEMINI_API_KEY;
    if (!key || key === 'MY_GEMINI_API_KEY') {
      console.warn('⚠️ GEMINI_API_KEY is not defined or is placeholder. OCR API will return a configuration error.');
      return null;
    }
    aiInstance = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });
  }
  return aiInstance;
}

// -----------------------------------------------------------------------------
// SECURE BACKEND API ENDPOINTS
// -----------------------------------------------------------------------------

// API Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    datetime: new Date().toISOString(),
    database: isFirebaseConfigured() && !firebaseLastError ? 'firebase' : 'local-persistent',
    firebaseConfigured: isFirebaseConfigured(),
    firebaseAvailable: isFirebaseConfigured() && !firebaseLastError,
    firebaseLastError: firebaseLastError || null,
    projectId: FIREBASE_CONFIG.projectId || null,
    storageBucket: FIREBASE_CONFIG.storageBucket || null
  });
});

app.get('/api/state', async (_req, res) => {
  try {
    res.json(await readState());
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'State read failed' });
  }
});

app.put('/api/state', async (req, res) => {
  try {
    res.json(await writeState(req.body || {}));
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'State save failed' });
  }
});

app.post('/api/state/reset', async (_req, res) => {
  try {
    res.json(await writeState(DEFAULT_STATE));
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'State reset failed' });
  }
});

app.get('/api/export/advances.csv', async (_req, res) => {
  const csv = advancesToCsv((await readState()).advances);
  res.header('Content-Type', 'text/csv; charset=utf-8');
  res.attachment(`clearadvance-${new Date().toISOString().slice(0, 10)}.csv`);
  res.send(csv);
});

app.get('/api/export/advance/:id.json', async (req, res) => {
  const state = await readState();
  const advance = state.advances.find(item => item.id === req.params.id);
  if (!advance) return res.status(404).json({ error: 'Advance not found' });
  const payload = {
    exportedAt: new Date().toISOString(),
    database: isFirebaseConfigured() && !firebaseLastError ? 'firebase' : 'local-persistent',
    advance
  };
  res.header('Content-Type', 'application/json; charset=utf-8');
  res.attachment(`${advance.id}-advance-request.json`);
  res.send(JSON.stringify(payload, null, 2));
});

app.get('/api/export/app-backup.json', async (_req, res) => {
  const backup = {
    exportedAt: new Date().toISOString(),
    state: await readState(),
    database: {
      backend: isFirebaseConfigured() ? 'firebase' : 'local',
      projectId: FIREBASE_CONFIG.projectId || null,
      storageBucket: FIREBASE_CONFIG.storageBucket || null
    },
    stores: {
      files: await readStore<StoredFileRecord[]>('files', []),
      vaultDocs: await readStore<any[]>('vault-docs', []),
      ocrScans: await readStore<any[]>('ocr-scans', []),
      clearanceActions: await readStore<any[]>('clearance-actions', []),
      reviewTransactions: await readStore<any[]>('review-transactions', [])
    }
  };
  res.header('Content-Type', 'application/json; charset=utf-8');
  res.attachment(`clearadvance-backup-${new Date().toISOString().slice(0, 10)}.json`);
  res.send(JSON.stringify(backup, null, 2));
});

app.get('/api/export/vault-docs.csv', async (_req, res) => {
  const docs = await readStore<any[]>('vault-docs', []);
  const files = await readStore<StoredFileRecord[]>('files', []);
  const rows = [
    ...docs.map(doc => ({
      id: doc.id,
      advId: doc.advId,
      clrId: doc.clrId,
      date: doc.date,
      type: doc.type,
      fileName: doc.fileName,
      status: doc.status,
      fileId: doc.fileId || ''
    })),
    ...files.map(file => ({
      id: file.id,
      advId: file.relatedId || '',
      clrId: '',
      date: file.createdAt.slice(0, 10),
      type: file.relatedType || 'ATTACHMENT',
      fileName: file.originalName,
      status: 'Uploaded',
      fileId: file.id
    }))
  ];
  const csv = recordsToCsv(['id', 'advId', 'clrId', 'date', 'type', 'fileName', 'status', 'fileId'], rows);
  res.header('Content-Type', 'text/csv; charset=utf-8');
  res.attachment(`vault-docs-${new Date().toISOString().slice(0, 10)}.csv`);
  res.send(csv);
});

app.get('/api/export/accounting-ledger.csv', async (_req, res) => {
  const rows = await readStore<Record<string, unknown>[]>('review-transactions', []);
  const headers = [
    'advNo', 'clrNo', 'employee', 'project', 'category', 'vendor', 'taxId',
    'docType', 'docNo', 'docDate', 'desc', 'qty', 'unit', 'price', 'lineTotal',
    'subtotal', 'vatAmount', 'whtAmount', 'netAmount', 'approvedAmount',
    'rejectedAmount', 'rejectReason', 'transferBank', 'transferDate',
    'transferRef', 'ocrScore', 'aiTrustScore'
  ];
  const csv = recordsToCsv(headers, rows);
  res.header('Content-Type', 'text/csv; charset=utf-8');
  res.attachment(`accounting-ledger-${new Date().toISOString().slice(0, 10)}.csv`);
  res.send(csv);
});

app.get('/api/files', async (req, res) => {
  const records = await readStore<StoredFileRecord[]>('files', []);
  const relatedId = typeof req.query.relatedId === 'string' ? req.query.relatedId : '';
  const relatedType = typeof req.query.relatedType === 'string' ? req.query.relatedType : '';
  res.json(records.filter(file =>
    (!relatedId || file.relatedId === relatedId) &&
    (!relatedType || file.relatedType === relatedType)
  ));
});

app.post('/api/files', async (req, res) => {
  try {
    const { mimeType, buffer } = decodeUpload(req.body);
    if (buffer.byteLength > 15 * 1024 * 1024) {
      return res.status(413).json({ error: 'File is larger than 15MB' });
    }

    const originalName = safeFileName(String(req.body?.fileName || 'attachment'));
    const ext = path.extname(originalName) || fileExtFromMime(mimeType);
    const id = `FILE-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const storedName = `${id}${ext}`;
    const resources = getFirebaseResources();
    let storagePath: string | undefined;
    if (resources) {
      const candidateStoragePath = `clearadvance/uploads/${storedName}`;
      try {
        await withFirebaseTimeout(uploadBytes(ref(resources.storage, candidateStoragePath), buffer, { contentType: mimeType }), 'Firebase Storage upload');
        storagePath = candidateStoragePath;
        firebaseLastError = '';
      } catch (error) {
        markFirebaseError(error);
        fs.writeFileSync(path.join(UPLOAD_DIR, storedName), buffer);
      }
    }
    if (!resources) {
      fs.writeFileSync(path.join(UPLOAD_DIR, storedName), buffer);
    }

    const record: StoredFileRecord = {
      id,
      fileName: originalName,
      originalName,
      storedName,
      mimeType,
      size: buffer.byteLength,
      relatedId: typeof req.body?.relatedId === 'string' ? req.body.relatedId : undefined,
      relatedType: typeof req.body?.relatedType === 'string' ? req.body.relatedType : undefined,
      source: typeof req.body?.source === 'string' ? req.body.source : undefined,
      createdAt: new Date().toISOString(),
      url: `/api/files/${id}/download`,
      isImage: mimeType.startsWith('image/'),
      storagePath
    };

    const files = await readStore<StoredFileRecord[]>('files', []);
    await writeStore('files', [record, ...files]);
    res.status(201).json(record);
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Upload failed' });
  }
});

app.get('/api/files/:id/download', async (req, res) => {
  const records = await readStore<StoredFileRecord[]>('files', []);
  const record = records.find(file => file.id === req.params.id);
  if (!record) return res.status(404).json({ error: 'File not found' });

  if (record.storagePath) {
    const resources = getFirebaseResources();
    if (!resources) return res.status(500).json({ error: 'Firebase Storage is not configured' });
    const downloadUrl = await withFirebaseTimeout(getDownloadURL(ref(resources.storage, record.storagePath)), 'Firebase Storage download URL');
    const fileResponse = await fetch(downloadUrl);
    if (!fileResponse.ok) return res.status(fileResponse.status).json({ error: 'Stored Firebase file is not readable' });
    const arrayBuffer = await fileResponse.arrayBuffer();
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(record.originalName)}"`);
    return res.send(Buffer.from(arrayBuffer));
  }

  const uploadRoot = path.resolve(UPLOAD_DIR);
  const absoluteFile = path.resolve(uploadRoot, record.storedName);
  if (!absoluteFile.startsWith(`${uploadRoot}${path.sep}`) || !fs.existsSync(absoluteFile)) {
    return res.status(404).json({ error: 'Stored file missing' });
  }

  const disposition = req.query.download === '1' ? 'attachment' : 'inline';
  res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(record.originalName)}"`);
  res.sendFile(absoluteFile);
});

app.get('/api/store/:key', async (req, res) => {
  res.json(await readStore(req.params.key, []));
});

app.put('/api/store/:key', async (req, res) => {
  res.json(await writeStore(req.params.key, req.body ?? []));
});

// Secure Server-Side Gemini API Proxy for Receipt OCR Analysis
app.post('/api/gemini/analyze-receipt', async (req, res) => {
  try {
    const { base64Data, mimeType, fileName } = req.body;
    const ai = getGeminiClient();

    if (!ai) {
      return res.status(503).json({
        success: false,
        requiresConfiguration: true,
        errorMessage: 'GEMINI_API_KEY is not configured. Add a real key to .env and restart the server before running OCR.'
      });
    }

    if (!base64Data || !mimeType) {
      return res.status(400).json({ error: 'Missing base64Data or mimeType for receipt image analysis' });
    }

    // Call real schema-guaranteed Gemini model
    console.log(`🤖 Invoking Gemini API secure OCR on: ${fileName || 'unnamed_receipt'}`);
    
    const parts: any[] = [
      {
        inlineData: {
          data: base64Data,
          mimeType: mimeType
        }
      },
      {
        text: `Analyze this receipt or tax invoice. Parse all details accurately into the requested JSON schema.
If any text is written in Thai, translate or translit relevant vendor/item tags if helpful, but keep names accurate.
Categorize each item correctly as one of: C01, C02, C03, C04, C05.
Invoice date must be in YYYY-MM-DD format.`
      }
    ];

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: { parts },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          required: ['vendor', 'taxId', 'invoiceNo', 'receiptNo', 'date', 'items'],
          properties: {
            vendor: {
              type: Type.STRING,
              description: 'The contractor, company, store, or vendor name'
            },
            taxId: {
              type: Type.STRING,
              description: '13-digit Thai corporate taxpayer ID if found, otherwise any tax ID'
            },
            invoiceNo: {
              type: Type.STRING,
              description: 'Invoice number or blank if not found'
            },
            receiptNo: {
              type: Type.STRING,
              description: 'Receipt number or bill reference'
            },
            date: {
              type: Type.STRING,
              description: 'Invoice/Receipt issue date in standard YYYY-MM-DD format'
            },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                required: ['desc', 'qty', 'unit', 'price', 'vat', 'wht', 'category'],
                properties: {
                  desc: { type: Type.STRING, description: 'Description of item or material line item' },
                  qty: { type: Type.NUMBER, description: 'Quantity (default 1)' },
                  unit: { type: Type.STRING, description: 'Unit name (e.g. ตัน, กล่อง, เส้น, ชิ้น)' },
                  price: { type: Type.NUMBER, description: 'Unit price in THB excluding VAT' },
                  vat: { type: Type.NUMBER, description: 'VAT percentage (usually 7 or 0)' },
                  wht: { type: Type.NUMBER, description: 'Withholding tax percentage if any (usually 3, 1, or 0)' },
                  category: { 
                    type: Type.STRING, 
                    description: 'One of: C01 (Labor & Services), C02 (Materials & Equipment), C03 (Transportation & Logistics), C04 (Utilities & System Installation), C05 (Miscellaneous)'
                  }
                }
              }
            }
          }
        }
      }
    });

    const textOutput = response.text;
    if (!textOutput) {
      throw new Error('Gemini API returned an empty model response');
    }

    const parsedJson = JSON.parse(textOutput.trim());
    return res.json({
      success: true,
      isFallback: false,
      data: parsedJson
    });

  } catch (error: any) {
    console.error('❌ Secure Gemini OCR execution failed:', error);
    return res.status(500).json({
      success: false,
      errorOccurred: true,
      errorMessage: error.message || 'Gemini OCR failed'
    });
  }
});

// -----------------------------------------------------------------------------
// VITE DEV SERVER OR STATIC PRODUCTION BUILD HANDLERS
// -----------------------------------------------------------------------------

async function initializeApp() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { port: HMR_PORT }
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`🚀 AdvPosh ERP Express + Vite server booted successfully on http://${HOST}:${PORT}`);
  });
}

initializeApp().catch(err => {
  console.error('❌ Failed to boots up server express:', err);
});
