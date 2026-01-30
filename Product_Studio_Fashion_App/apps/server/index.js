// ============================================================================
// IMPORTS & SETUP
// ============================================================================

import path from 'path';
import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { parse } from 'csv-parse/sync';
import { GoogleGenAI, createUserContent } from "@google/genai";

// Setup paths for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// Define paths for static files and dataset
const webPublicPath = path.resolve(__dirname, '../web/public');
const webSrcPath = path.resolve(__dirname, '../web/src');
const datasetPath = path.resolve(__dirname, '../../dataset/dataset.csv');
const datasetImagesPath = path.resolve(__dirname, '../../dataset/images');
const wardrobeUploadsPath = path.resolve(__dirname, '../../uploads/wardrobe');
const wardrobeDataPath = path.resolve(wardrobeUploadsPath, 'wardrobe.json');
const wardrobeOutfitsPath = path.resolve(wardrobeUploadsPath, 'outfits.json');
const uploadsRootPath = path.resolve(__dirname, '../../uploads');
const preferencesJsonPath = path.resolve(uploadsRootPath, 'preferences.json');
const preferencesYamlPath = path.resolve(uploadsRootPath, 'preferences.yaml');

// Initialize Express app
const app = express();
const port = process.env.PORT || 3000;
app.use(express.json());

// Configure multer for handling file uploads
const upload = multer({ storage: multer.memoryStorage() });
const wardrobeStorage = multer.diskStorage({
  destination: function (_req, _file, cb) {
    cb(null, wardrobeUploadsPath);
  },
  filename: function (_req, file, cb) {
    const safeBase = (file.originalname || 'item')
      .replace(/\s+/g, '_')
      .replace(/[^a-zA-Z0-9_\.-]/g, '')
      .toLowerCase();
    const ext = safeBase.includes('.') ? safeBase.substring(safeBase.lastIndexOf('.')) : '';
    const base = safeBase.replace(ext, '');
    const unique = `${base}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext || '.jpg'}`;
    cb(null, unique);
  }
});
const wardrobeUpload = multer({ storage: wardrobeStorage });

// ============================================================================
// DATA LOADING
// ============================================================================

/**
 * Loads the product dataset from CSV file into memory
 * @returns {Array} Array of product objects
 */
function loadDataset() {
  let dataset = [];
  try {
    const csvContent = readFileSync(datasetPath, 'utf-8');
    // Skip the first two header rows and parse
    const lines = csvContent.split('\n');
    const dataLines = lines.slice(2).join('\n');
    const records = parse(dataLines, {
      columns: ['ID', 'Gender_Group', 'Master_Category', 'Sub_Category', 'Type', 'Color', 'Season', 'Year', 'Usage', 'Product_Title'],
      skip_empty_lines: true,
      trim: true,
    });
    dataset = records;
    console.log(`✓ Loaded ${dataset.length} products from dataset`);
  } catch (error) {
    console.error('✗ Error loading dataset:', error);
  }
  return dataset;
}

const dataset = loadDataset();

// ============================================================================
// AI INITIALIZATION
// ============================================================================

/**
 * Initializes the Gemini AI client
 */
function initializeAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn('⚠ Warning: GEMINI_API_KEY not found in environment variables');
  }
  return new GoogleGenAI({ apiKey });
}

const ai = initializeAI();

// ============================================================================
// USER PROFILE MANAGEMENT
// ============================================================================

/**
 * In-memory user profile that accumulates preferences and notes across sessions
 * This is a simple implementation - in production, you'd use a database
 */
const aggregatedProfile = {
  preferences: {},  // Structured preferences (gender, colors, styles, etc.)
  notes: [],         // Semantic notes about user preferences
};

// Load preferences from JSON file if exists (persisted state)
try {
  mkdirSync(uploadsRootPath, { recursive: true });
  if (existsSync(preferencesJsonPath)) {
    const raw = readFileSync(preferencesJsonPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      aggregatedProfile.preferences = parsed.preferences || {};
      aggregatedProfile.notes = parsed.notes || [];
    }
  }
} catch (e) {
  console.warn('Could not load persisted preferences', e);
}

function writePreferencesFiles(profile) {
  try {
    // Save JSON
    writeFileSync(preferencesJsonPath, JSON.stringify(profile, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Failed to write preferences JSON', e);
  }
  try {
    // Minimal YAML serializer for our simple structure
    const lines = [];
    lines.push('preferences:');
    const prefs = profile.preferences || {};
    Object.keys(prefs).forEach((key) => {
      const value = prefs[key];
      if (Array.isArray(value)) {
        lines.push(`  ${key}:`);
        value.forEach((v) => {
          lines.push(`    - ${String(v).replace(/\n/g, ' ')}`);
        });
      } else if (value && typeof value === 'object') {
        lines.push(`  ${key}:`);
        Object.keys(value).forEach((k2) => {
          lines.push(`    ${k2}: ${String(value[k2]).replace(/\n/g, ' ')}`);
        });
      } else if (value !== undefined) {
        lines.push(`  ${key}: ${String(value).replace(/\n/g, ' ')}`);
      }
    });
    lines.push('notes:');
    (profile.notes || []).forEach((n) => {
      lines.push(`  - ${String(n).replace(/\n/g, ' ')}`);
    });
    const yaml = lines.join('\n') + '\n';
    writeFileSync(preferencesYamlPath, yaml, 'utf-8');
  } catch (e) {
    console.warn('Failed to write preferences YAML', e);
  }
}

/**
 * Merges incoming preferences with existing preferences
 * Arrays are combined (no duplicates), strings replace existing values
 * @param {Object} existing - Current preferences object
 * @param {Object} incoming - New preferences to merge in
 * @returns {Object} Merged preferences object
 */
function mergePreferences(existing = {}, incoming = {}) {
  const merged = { ...existing };
  
  Object.entries(incoming).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      // For arrays, combine and remove duplicates
      const baseArray = Array.isArray(merged[key]) ? merged[key] : [];
      const combined = [...baseArray];
      value.forEach((item) => {
        if (item && !combined.includes(item)) {
          combined.push(item);
        }
      });
      if (combined.length) {
        merged[key] = combined;
      }
    } else if (value && typeof value === 'string') {
      // For strings, replace existing value
      merged[key] = value;
    }
  });
  
  return merged;
}

/**
 * Strictly updates existing preferences without adding new keys or appending.
 * - Only updates keys that already exist in 'existing'
 * - Arrays replace entirely
 * - Strings replace values
 * - Ignores unknown keys
 */
function updateExistingPreferences(existing = {}, incoming = {}) {
  const updated = { ...existing };
  Object.entries(incoming).forEach(([key, value]) => {
    if (!(key in existing)) {
      return;
    }
    if (Array.isArray(value)) {
      updated[key] = value.filter((v) => v != null && v !== '');
    } else if (typeof value === 'string') {
      updated[key] = value;
    } else if (value && typeof value === 'object') {
      // For nested objects, replace entirely for simplicity
      updated[key] = value;
    }
  });
  return updated;
}

/**
 * Merges incoming notes with existing notes, avoiding duplicates
 * @param {Array} existing - Current notes array
 * @param {Array} incoming - New notes to add
 * @returns {Array} Combined notes array without duplicates
 */
function mergeNotes(existing = [], incoming = []) {
  const combined = [...existing];
  incoming.forEach((note) => {
    if (note && !combined.includes(note)) {
      combined.push(note);
    }
  });
  return combined;
}

// ============================================================================
// AI RESPONSE PARSING
// ============================================================================

/**
 * Parses JSON from AI responses, handling common formatting issues
 * AI models sometimes wrap JSON in markdown code blocks or add extra text
 * @param {string} responseText - Raw text response from AI
 * @returns {Object} Parsed JSON object
 * @throws {Error} If JSON cannot be parsed
 */
function parseJSONFromResponse(responseText) {
  let jsonString = responseText;
  
  // Try to extract JSON (object or array) from markdown code blocks first
  const codeBlockMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (codeBlockMatch) {
    jsonString = codeBlockMatch[1];
  } else {
    // Otherwise, try to find JSON object or array boundaries
    const objStartIndex = responseText.indexOf('{');
    const objEndIndex = responseText.lastIndexOf('}');
    const arrStartIndex = responseText.indexOf('[');
    const arrEndIndex = responseText.lastIndexOf(']');
    let start = -1;
    let end = -1;
    // Prefer whichever valid structure appears first
    const candidates = [];
    if (objStartIndex !== -1 && objEndIndex > objStartIndex) {
      candidates.push({ start: objStartIndex, end: objEndIndex, type: 'object' });
    }
    if (arrStartIndex !== -1 && arrEndIndex > arrStartIndex) {
      candidates.push({ start: arrStartIndex, end: arrEndIndex, type: 'array' });
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => a.start - b.start);
      start = candidates[0].start;
      end = candidates[0].end;
      jsonString = responseText.substring(start, end + 1);
    }
  }
  
  // Clean up common JSON issues
  jsonString = jsonString.trim();
  
  // Try parsing first
  try {
    return JSON.parse(jsonString);
  } catch (firstError) {
    // If that fails, try to fix common issues
    try {
      // Remove trailing commas before closing braces/brackets
      let fixed = jsonString.replace(/,(\s*[}\]])/g, '$1');
      // Remove comments (though JSON shouldn't have them)
      fixed = fixed.replace(/\/\/.*$/gm, '');
      fixed = fixed.replace(/\/\*[\s\S]*?\*\//g, '');
      return JSON.parse(fixed);
    } catch (secondError) {
      console.warn("Could not parse JSON from response:", firstError.message);
      console.warn("Response preview:", responseText.substring(0, 500));
      throw firstError;
    }
  }
}

// ============================================================================
// PREFERENCE MAPPING
// ============================================================================

/**
 * Maps user preferences to dataset-compatible attributes
 * Converts user-friendly terms (e.g., "male") to dataset values (e.g., "Men")
 * @param {Object} preferences - User preferences object
 * @returns {Object} Dataset-compatible attributes object
 */
function mapPreferencesToDatasetAttributes(preferences) {
  const attributes = {};
  
  // Map gender: user terms -> dataset values
  if (preferences.gender) {
    const genderMap = {
      'male': 'Men',
      'female': 'Women',
      'men': 'Men',
      'women': 'Women',
      'boy': 'Boys',
      'girl': 'Girls',
      'unisex': 'Unisex'
    };
    const mapped = genderMap[preferences.gender.toLowerCase()];
    if (mapped) attributes.gender = mapped;
  }
  
  // Map occasion/usage: user terms -> dataset Usage field values
  if (preferences.occasion) {
    const occasionArray = Array.isArray(preferences.occasion) ? preferences.occasion : [preferences.occasion];
    const usageValues = [];
    occasionArray.forEach(occ => {
      const occLower = occ.toLowerCase();
      if (occLower.includes('formal') || occLower.includes('business') || occLower.includes('professional')) {
        usageValues.push('Formal');
      } else if (occLower.includes('casual') || occLower.includes('everyday') || occLower.includes('relaxed')) {
        usageValues.push('Casual');
      } else if (occLower.includes('ethnic') || occLower.includes('traditional')) {
        usageValues.push('Ethnic');
      }
    });
    if (usageValues.length > 0) {
      attributes.usage = usageValues;
    }
  }
  
  // Map colors: normalize similar colors (e.g., navy -> blue)
  if (preferences.colors && Array.isArray(preferences.colors) && preferences.colors.length > 0) {
    const normalizedColors = [];
    preferences.colors.forEach(color => {
      const colorLower = color.toLowerCase().trim();
      const colorMap = {
        'navy': 'blue', 'charcoal': 'grey', 'gray': 'grey',
        'beige': 'white', 'ivory': 'white', 'cream': 'white',
        'maroon': 'red', 'burgundy': 'red',
        'rose': 'pink', 'coral': 'pink',
        'olive': 'green', 'mint': 'green', 'emerald': 'green',
        'violet': 'purple', 'lavender': 'purple',
        'indigo': 'blue', 'teal': 'blue', 'cyan': 'blue',
        'tan': 'brown', 'khaki': 'brown',
        'amber': 'yellow', 'gold': 'yellow',
        'peach': 'orange',
      };
      const mappedColor = colorMap[colorLower] || colorLower;
      if (!normalizedColors.includes(mappedColor)) {
        normalizedColors.push(mappedColor);
      }
    });
    attributes.colors = normalizedColors;
  }
  
  // Map styles to article types (e.g., "tshirt" -> ["Tshirts", "Shirts"])
  if (preferences.styles && Array.isArray(preferences.styles)) {
    const styleMap = {
      'tshirt': ['Tshirts', 'Shirts'], 't-shirt': ['Tshirts', 'Shirts'], 'tee': ['Tshirts'],
      'shirt': ['Shirts', 'Tshirts'],
      'jeans': ['Jeans', 'Trousers'], 'pants': ['Trousers', 'Jeans'], 'trousers': ['Trousers', 'Jeans'],
      'dress': ['Dresses'], 'gown': ['Dresses'],
      'jacket': ['Jackets', 'Coats'], 'coat': ['Jackets', 'Coats'], 'blazer': ['Jackets'],
      'sweater': ['Sweaters', 'Sweatshirts'], 'sweatshirt': ['Sweaters', 'Sweatshirts'], 'cardigan': ['Sweaters'],
      'shorts': ['Shorts'],
      'top': ['Tshirts', 'Shirts', 'Tops'],
      'bottom': ['Jeans', 'Trousers', 'Shorts'],
      'kurta': ['Kurtas', 'Kurtis'], 'kurti': ['Kurtas', 'Kurtis'],
    };
    const articleTypes = [];
    preferences.styles.forEach(style => {
      const styleLower = style.toLowerCase().trim();
      Object.keys(styleMap).forEach(key => {
        if (styleLower.includes(key) || key.includes(styleLower)) {
          styleMap[key].forEach(type => {
            if (!articleTypes.includes(type)) {
              articleTypes.push(type);
            }
          });
        }
      });
    });
    if (articleTypes.length > 0) {
      attributes.articleTypes = articleTypes;
    }
  }
  
  return attributes;
}

// ============================================================================
// DATASET FILTERING
// ============================================================================

// Color similarity groups for fuzzy matching
const colorSimilarities = {
  'black': ['black', 'charcoal', 'navy', 'dark'],
  'white': ['white', 'cream', 'ivory', 'beige'],
  'blue': ['blue', 'navy', 'indigo', 'teal', 'cyan'],
  'red': ['red', 'maroon', 'burgundy', 'rose', 'pink'],
  'green': ['green', 'olive', 'mint', 'emerald'],
  'yellow': ['yellow', 'gold', 'amber'],
  'purple': ['purple', 'violet', 'lavender'],
  'orange': ['orange', 'coral', 'peach'],
  'grey': ['grey', 'gray', 'silver', 'charcoal'],
  'brown': ['brown', 'tan', 'khaki', 'beige'],
  'pink': ['pink', 'rose', 'coral'],
};

// Article type similarity groups for flexible matching
const articleTypeSimilarities = {
  'Tshirts': ['Tshirts', 'Shirts', 'Tops'],
  'Shirts': ['Shirts', 'Tshirts', 'Tops'],
  'Jeans': ['Jeans', 'Trousers', 'Pants'],
  'Trousers': ['Trousers', 'Jeans', 'Pants'],
  'Dresses': ['Dresses', 'Gowns'],
  'Jackets': ['Jackets', 'Coats', 'Blazers'],
  'Sweaters': ['Sweaters', 'Sweatshirts', 'Cardigans'],
};

/**
 * Filters the dataset based on attributes with progressive relaxation
 * Applies filters in priority order: gender > usage > article type > color
 * Relaxes less important filters if results are too small
 * @param {Object} attributes - Filter attributes (gender, usage, articleTypes, colors)
 * @returns {Array} Filtered array of products
 */
function filterDataset(attributes) {
  let filtered = [...dataset];
  const originalSize = filtered.length;
  
  // Step 1: Apply gender filter (most important, always strict)
  if (attributes.gender) {
    filtered = filtered.filter(item => item.Gender_Group === attributes.gender);
  }
  
  // Step 2: Apply usage filter (important, but allow fallback if too restrictive)
  if (attributes.usage && attributes.usage.length > 0) {
    const usageFiltered = filtered.filter(item => attributes.usage.includes(item.Usage));
    // Only apply if we still have a reasonable number of results (at least 10% of previous set)
    if (usageFiltered.length >= Math.max(10, filtered.length * 0.1)) {
      filtered = usageFiltered;
    }
  }
  
  // Step 3: Apply article type filter (STRICT - when explicitly requested, must match)
  if (attributes.articleTypes && attributes.articleTypes.length > 0) {
    const typeFiltered = filtered.filter(item => {
      const itemType = item.Type || '';
      // Exact match first
      if (attributes.articleTypes.includes(itemType)) {
        return true;
      }
      // Allow similar types (e.g., Shirts <-> Tshirts)
      return attributes.articleTypes.some(attrType => {
        const similarTypes = articleTypeSimilarities[attrType] || [];
        return similarTypes.some(similar => itemType === similar);
      });
    });
    
    // Always apply article type filter if specified - even if only 1 result
    // Better to return correct type than wrong type
    if (typeFiltered.length > 0) {
      console.log(`Article type filter: ${filtered.length} -> ${typeFiltered.length} (types: ${attributes.articleTypes.join(', ')})`);
      filtered = typeFiltered;
    } else {
      console.warn(`No items found for article types: ${attributes.articleTypes.join(', ')}. Available types:`, 
        [...new Set(filtered.map(item => item.Type))].slice(0, 10));
    }
  }
  
  // Step 4: Apply color filter (most flexible, fuzzy matching)
  if (attributes.colors && attributes.colors.length > 0) {
    const colorFiltered = filtered.filter(item => {
      const itemColor = (item.Color || '').toLowerCase();
      
      // Check for exact or partial match
      const hasExactMatch = attributes.colors.some(color => 
        itemColor.includes(color.toLowerCase()) || color.toLowerCase().includes(itemColor)
      );
      if (hasExactMatch) return true;
      
      // Check for similar colors
      return attributes.colors.some(color => {
        const colorLower = color.toLowerCase();
        const similarColors = colorSimilarities[colorLower] || [colorLower];
        return similarColors.some(similar => 
          itemColor.includes(similar) || similar.includes(itemColor)
        );
      });
    });
    
    // Only apply color filter if we still have enough results (at least 20% of previous set)
    // Color is least important, so be lenient
    if (colorFiltered.length >= Math.max(20, filtered.length * 0.2)) {
      filtered = colorFiltered;
    }
  }
  
  // Final check: if we filtered too much, relax color filter (but keep article type)
  // Article type is critical - if user asks for shirts, they want shirts!
  if (filtered.length < 5 && originalSize > 100 && attributes.colors && attributes.colors.length > 0) {
    // Rebuild without color filter, but KEEP article type filter
    filtered = [...dataset];
    if (attributes.gender) {
      filtered = filtered.filter(item => item.Gender_Group === attributes.gender);
    }
    if (attributes.usage && attributes.usage.length > 0) {
      const usageFiltered = filtered.filter(item => attributes.usage.includes(item.Usage));
      if (usageFiltered.length >= 5) {
        filtered = usageFiltered;
      }
    }
    // CRITICAL: Always apply article type filter if specified
    if (attributes.articleTypes && attributes.articleTypes.length > 0) {
      const typeFiltered = filtered.filter(item => {
        const itemType = item.Type || '';
        if (attributes.articleTypes.includes(itemType)) {
          return true;
        }
        return attributes.articleTypes.some(attrType => {
          const similarTypes = articleTypeSimilarities[attrType] || [];
          return similarTypes.some(similar => itemType === similar);
        });
      });
      if (typeFiltered.length > 0) {
        filtered = typeFiltered;
      }
    }
  }
  
  // Absolute minimum: if we have gender, at least return items for that gender
  // BUT: if article type was specified, we MUST respect it (even if 0 results)
  if (filtered.length === 0 && attributes.gender) {
    if (attributes.articleTypes && attributes.articleTypes.length > 0) {
      // User asked for specific type - return empty rather than wrong type
      console.warn(`No ${attributes.articleTypes.join('/')} found for ${attributes.gender}`);
      return [];
    }
    // No specific type requested, so gender-only is OK
    filtered = dataset.filter(item => item.Gender_Group === attributes.gender);
  }
  
  return filtered;
}

// ============================================================================
// STATIC FILE SERVING
// ============================================================================

app.use(express.static(webPublicPath));
app.use('/src', express.static(webSrcPath));
app.use('/dataset/images', express.static(datasetImagesPath));
// Ensure wardrobe uploads directory and data file exist
try {
  mkdirSync(wardrobeUploadsPath, { recursive: true });
  if (!existsSync(wardrobeDataPath)) {
    writeFileSync(wardrobeDataPath, JSON.stringify([]), 'utf-8');
  }
  if (!existsSync(wardrobeOutfitsPath)) {
    writeFileSync(wardrobeOutfitsPath, JSON.stringify({}, null, 2), 'utf-8');
  }
} catch (e) {
  console.warn('Could not initialize wardrobe storage', e);
}
// Serve wardrobe images
app.use('/uploads/wardrobe', express.static(wardrobeUploadsPath));

// ============================================================================
// API ENDPOINTS
// ============================================================================

/**
 * GET /api/profile
 * Returns the current user profile (preferences and notes)
 */
app.get('/api/profile', (_req, res) => {
  res.json(aggregatedProfile);
});

/**
 * GET /api/catalog
 * Returns a list of catalog items filtered by current preferences
 */
app.get('/api/catalog', (_req, res) => {
  try {
    const q = _req.query || {};
    const arrayKeys = new Set(['colors', 'styles', 'brands', 'materials', 'occasion', 'patterns', 'fit']);
    const scalarKeys = new Set(['gender', 'price_range']);
    const pref = {};
    let hasFilters = false;
    if (Array.isArray(q.key) && Array.isArray(q.value) && q.key.length === q.value.length) {
      for (let i = 0; i < q.key.length; i++) {
        const k = String(q.key[i] || '').toLowerCase();
        const v = String(q.value[i] || '');
        if (!k || !v) continue;
        hasFilters = true;
        if (arrayKeys.has(k)) {
          if (!Array.isArray(pref[k])) pref[k] = [];
          if (!pref[k].includes(v)) pref[k].push(v);
        } else if (scalarKeys.has(k)) {
          pref[k] = v;
        } else {
          // Unknown keys treated as array values
          if (!Array.isArray(pref[k])) pref[k] = [];
          if (!pref[k].includes(v)) pref[k].push(v);
        }
      }
    } else if (q.key && q.value) {
      const k = String(q.key).toLowerCase();
      const v = String(q.value);
      hasFilters = true;
      if (arrayKeys.has(k)) {
        pref[k] = [v];
      } else if (scalarKeys.has(k)) {
        pref[k] = v;
      } else {
        pref[k] = [v];
      }
    }
    const attributes = hasFilters
      ? mapPreferencesToDatasetAttributes(pref)
      : mapPreferencesToDatasetAttributes(aggregatedProfile.preferences || {});
    const filtered = filterDataset(attributes);
    const items = filtered.slice(0, 36).map((product) => ({
      id: product.ID,
      title: product.Product_Title || 'Untitled Product',
      type: product.Type || '',
      color: product.Color || '',
      usage: product.Usage || '',
      imagePath: `/dataset/images/${product.ID}.jpg`,
    }));
    res.json({ items });
  } catch (e) {
    console.error('Catalog error:', e);
    res.status(500).json({ items: [] });
  }
});

/**
 * DELETE /api/preferences/tag
 * Body: { key: string, value: string }
 * Removes a tag/value from an array preference and persists
 */
app.delete('/api/preferences/tag', (req, res) => {
  try {
    const src = (req.body && Object.keys(req.body).length > 0) ? req.body : req.query;
    const { key, value } = src || {};
    if (!key || typeof key !== 'string' || !value || typeof value !== 'string') {
      return res.status(400).json({ error: 'key and value are required' });
    }
    const prefs = aggregatedProfile.preferences || {};
    if (!Array.isArray(prefs[key])) {
      return res.status(400).json({ error: 'Preference key is not an array or does not exist' });
    }
    const beforeLen = prefs[key].length;
    prefs[key] = prefs[key].filter((v) => String(v) !== value);
    const afterLen = prefs[key].length;
    aggregatedProfile.preferences = prefs;
    writePreferencesFiles(aggregatedProfile);
    return res.json({
      removed: beforeLen !== afterLen,
      preferences: aggregatedProfile.preferences,
    });
  } catch (e) {
    console.error('Failed to delete preference tag', e);
    return res.status(500).json({ error: 'Failed to update preferences' });
  }
});

/**
 * GET /api/wardrobe
 * Returns saved wardrobe items
 */
app.get('/api/wardrobe', (_req, res) => {
  try {
    const raw = readFileSync(wardrobeDataPath, 'utf-8');
    const items = JSON.parse(raw);
    // attach public URL for each item's image
    const withUrls = Array.isArray(items) ? items.map((it) => ({
      ...it,
      imageUrl: `/uploads/wardrobe/${it.imageFilename}`,
    })) : [];
    res.json({ items: withUrls });
  } catch (e) {
    console.error('Failed to read wardrobe data', e);
    res.json({ items: [] });
  }
});

/**
 * Analyze a wardrobe image with Gemini to extract item names and tags.
 * Returns: Array<{ name: string, tags: string[] }>
 */
async function analyzeWardrobeImage(buffer, mimeType) {
  try {
    const parts = [
      {
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: buffer.toString('base64'),
        },
      },
      {
        text: `
You are an assistant that classifies clothing images.
TASK: Identify each distinct garment and key attributes (color, pattern, material if obvious).
Return STRICT JSON ONLY as an ARRAY of items:
[
  {
    "name": "Short, human-friendly label (e.g., 'White T-Shirt')",
    "tags": ["lowercase", "concise", "like", "white", "tshirt"]
  }
]
Rules:
- Keep "name" short (2-4 words).
- "tags" should be lowercase tokens; include the main type (e.g., "tshirt", "shirt", "jeans", "dress", "jacket", etc.) and main color(s).
- If unsure, best-effort guess; avoid brand names.
        `.trim(),
      },
    ];
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent(parts),
    });
    const text = result.text;
    const parsed = parseJSONFromResponse(text);
    let items = [];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && (typeof parsed === 'object') && (parsed.name || parsed.tags)) {
      items = [parsed];
    }
    const normalized = items.map((it) => {
      const name = (it && typeof it.name === 'string' && it.name.trim()) ? it.name.trim() : '';
      const tags = Array.isArray(it?.tags) ? it.tags
        .filter(t => typeof t === 'string' && t.trim())
        .map(t => t.trim().toLowerCase()) : [];
      return { name, tags };
    }).filter(it => it.name || (it.tags && it.tags.length > 0));
    return normalized;
  } catch (e) {
    console.warn('Wardrobe image analysis failed', e?.message || e);
    return [];
  }
}

/**
 * POST /api/wardrobe/upload
 * Upload wardrobe images; returns newly added items
 */
 app.post('/api/wardrobe/upload', wardrobeUpload.array('files', 20), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: 'No files uploaded' });
    }
    // Read existing
    let existing = [];
    try {
      existing = JSON.parse(readFileSync(wardrobeDataPath, 'utf-8'));
      if (!Array.isArray(existing)) existing = [];
    } catch {
      existing = [];
    }
    // Build new items
  const newItems = [];
  for (const f of files) {
    // Analyze with AI - may return multiple items per image
    let analyzed = [];
    try {
      const buf = readFileSync(f.path);
      analyzed = await analyzeWardrobeImage(buf, f.mimetype);
    } catch {
      analyzed = [];
    }
    if (Array.isArray(analyzed) && analyzed.length > 0) {
      for (const info of analyzed) {
        newItems.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: (info.name && info.name.trim()) || f.originalname || 'Wardrobe Item',
          imageFilename: f.filename,
          tags: Array.isArray(info.tags) ? info.tags : [],
          addedAt: new Date().toISOString(),
        });
      }
    } else {
      // Fallback: single item with no tags
      newItems.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: f.originalname || 'Wardrobe Item',
        imageFilename: f.filename,
        tags: [],
        addedAt: new Date().toISOString(),
      });
    }
  }
    const updated = [...newItems, ...existing];
    writeFileSync(wardrobeDataPath, JSON.stringify(updated, null, 2), 'utf-8');
    // respond with public URLs
    const withUrls = newItems.map((it) => ({
      ...it,
      imageUrl: `/uploads/wardrobe/${it.imageFilename}`,
    }));
    res.json({ items: withUrls });
  } catch (e) {
    console.error('Wardrobe upload failed', e);
    res.status(500).json({ error: 'Upload failed' });
  }
});

/**
 * POST /api/prompt
 * Updates user profile based on text description and/or uploaded images
 * Uses AI to extract preferences and semantic notes
 */
app.post('/api/prompt', upload.array('images', 10), async (req, res) => {
  const { preferenceDescription, strictUpdate } = req.body;
  const images = req.files || [];

  // Validate input
  if ((!images || images.length === 0) && !preferenceDescription) {
    return res.status(400).json({ error: 'Provide at least an image or a text preference description.' });
  }

  try {
    const parts = [];

    // Add uploaded images as base64-encoded inline data
    images.forEach(image => {
      parts.push({
        inlineData: {
          mimeType: image.mimetype,
          data: image.buffer.toString("base64"),
        },
      });
    });

    // Build prompt for AI to extract preferences
    const instructions = `
You are an expert fashion stylist. Update the user's persistent style profile.

Existing structured preferences (JSON):
${JSON.stringify(aggregatedProfile.preferences || {}, null, 2)}

Existing semantic notes (bulleted quick facts):
${aggregatedProfile.notes.length ? aggregatedProfile.notes.join(' | ') : 'None'}

New user input description:
${preferenceDescription || 'No new text provided'}

TASK:
1. Infer any new or updated preference values for keys like:
   - gender: "male", "female", "men", "women", "unisex" (CRITICAL for recommendations)
   - price_range: "budget", "mid-range", "premium", "luxury"
   - colors: ["array", "of", "color", "names"]
   - styles: ["tshirt", "shirt", "jeans", "dress", "jacket", etc.] (article types)
   - brands: ["brand", "names"]
   - materials: ["cotton", "linen", "wool", etc.]
   - occasion: ["casual", "formal", "ethnic", "business", "everyday"] (CRITICAL - maps to Usage field)
   - patterns: ["solid", "striped", "floral", etc.]
   - fit: ["slim", "regular", "loose", etc.]
2. Produce bite-sized semantic notes (e.g., "only shops Uniqlo", "avoids wool", "prefers monochrome looks").
3. IMPORTANT: Try to extract gender and occasion/usage from the input if not already present, as these are critical for recommendations.

OUTPUT STRICTLY AS JSON WITH THIS SHAPE:
{
  "preferences": {
    "gender": "male/female/men/women/unisex",
    "price_range": "optional string",
    "colors": ["array", "of", "values"],
    "styles": [],
    "brands": [],
    "materials": [],
    "occasion": [],
    "patterns": [],
    "fit": [],
    "...additional_keys": []
  },
  "notes": [
    "short semantic note 1",
    "short semantic note 2"
  ]
}
Include only keys with meaningful data.`;

    parts.push({ text: instructions });

    // Call AI to extract preferences
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent(parts),
    });
    
    const responseText = result.text;
    let parsed = {};

    // Parse AI response
    try {
      parsed = parseJSONFromResponse(responseText);
    } catch (parseError) {
      console.warn("Could not parse JSON from Gemini response, ignoring update.", parseError);
    }

    // Merge new preferences and notes into profile
    if (parsed.preferences || parsed.notes) {
      const incomingPrefs = parsed.preferences || {};
      const useStrict = String(strictUpdate).toLowerCase() === 'true';
      if (useStrict) {
        aggregatedProfile.preferences = updateExistingPreferences(aggregatedProfile.preferences, incomingPrefs);
        // In strict mode, do not append new notes (avoid adding new items)
      } else {
        aggregatedProfile.preferences = mergePreferences(aggregatedProfile.preferences, incomingPrefs);
        aggregatedProfile.notes = mergeNotes(aggregatedProfile.notes, parsed.notes || []);
      }
      // Persist to uploads/preferences.json and preferences.yaml
      writePreferencesFiles(aggregatedProfile);
    }

    res.json(aggregatedProfile);

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to generate content' });
  }
});

/**
 * POST /api/analyze-temp
 * Analyze uploaded images (field: images) and return detected items without saving
 */
app.post('/api/analyze-temp', upload.array('images', 10), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: 'No images provided' });
    }
    const results = [];
    for (const f of files) {
      const analyzed = await analyzeWardrobeImage(f.buffer, f.mimetype);
      if (Array.isArray(analyzed)) {
        results.push(...analyzed);
      }
    }
    res.json({ items: results });
  } catch (e) {
    console.error('Analyze temp failed', e);
    res.status(500).json({ error: 'Analysis failed' });
  }
});

// ============================================================================
// RECOMMENDATION ENDPOINT HELPERS
// ============================================================================

/**
 * Extracts fashion attributes from user query using AI
 * @param {string} query - User's recommendation request
 * @returns {Object} Extracted attributes object
 */
async function extractAttributesFromQuery(query, basePreferences = {}) {
  const extractPrompt = `
Extract fashion-related attributes from this user query: "${query}"

User's existing preferences:
${JSON.stringify(basePreferences || {}, null, 2)}

Extract any mentioned attributes like:
- gender (male/female/men/women/unisex)
- occasion/usage (casual/formal/ethnic)
- colors
- styles/article types: IMPORTANT - map to specific types like "shirt" -> ["shirt"], "tshirt" -> ["tshirt"], "jeans" -> ["jeans"], "dress" -> ["dress"], etc.

CRITICAL: If the query mentions a specific clothing item (shirt, tshirt, jeans, dress, etc.), you MUST include it in the "styles" array. This is essential for accurate filtering.

OUTPUT STRICTLY AS JSON:
{
  "extractedAttributes": {
    "gender": "optional",
    "occasion": ["optional"],
    "colors": ["optional"],
    "styles": ["optional - MUST include if query mentions specific clothing items"]
  }
}
Only include attributes explicitly mentioned or strongly implied in the query.`;

  try {
    const extractResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent([{ text: extractPrompt }]),
    });
    const extractText = extractResult.text;
    const extractParsed = parseJSONFromResponse(extractText);
    
    if (extractParsed.extractedAttributes) {
      // Merge extracted attributes with existing preferences
      const mergedPrefs = mergePreferences(aggregatedProfile.preferences, extractParsed.extractedAttributes);
      return mapPreferencesToDatasetAttributes(mergedPrefs);
    }
  } catch (extractError) {
    console.warn('Could not extract attributes from query', extractError);
  }
  
  return {};
}

/**
 * Extracts article types directly from query keywords (fallback if AI misses it)
 * @param {string} query - User's recommendation request
 * @returns {Array} Array of article type strings
 */
function extractArticleTypesFromKeywords(query) {
  const queryLower = query.toLowerCase();
  const directArticleTypes = [];
  const directStyleMap = {
    'shirt': ['Shirts', 'Tshirts'],
    'tshirt': ['Tshirts', 'Shirts'],
    't-shirt': ['Tshirts', 'Shirts'],
    'jeans': ['Jeans'],
    'pants': ['Trousers', 'Jeans'],
    'trousers': ['Trousers'],
    'dress': ['Dresses'],
    'jacket': ['Jackets'],
    'sweater': ['Sweaters'],
    'shorts': ['Shorts'],
    'watch': ['Watches'],
    'camisole': ['Camisoles'],
    'pendant': ['Pendant'],
    'lounge pants': ['Lounge Pants'],
  };
  
  Object.keys(directStyleMap).forEach(keyword => {
    if (queryLower.includes(keyword)) {
      directStyleMap[keyword].forEach(type => {
        if (!directArticleTypes.includes(type)) {
          directArticleTypes.push(type);
        }
      });
    }
  });
  
  return directArticleTypes;
}

/**
 * Prepares product data (images and descriptions) for AI analysis
 * @param {Array} products - Array of product objects to prepare
 * @returns {Object} Object containing parts array, valid IDs set, and product data map
 */
function prepareProductsForAI(products) {
  const parts = [];
  const validProductIds = new Set();
  const productIdToData = new Map();
  const productList = [];
  
  for (let idx = 0; idx < products.length; idx++) {
    const item = products[idx];
    const productId = item.ID || '';
    if (!productId) continue;
    
    // Track valid IDs for strict validation
    validProductIds.add(productId);
    productIdToData.set(productId, item);
    
    // Build product description
    const description = `[${idx + 1}] Product ID: ${productId}
Title: ${item.Product_Title || 'Untitled Product'}
Gender: ${item.Gender_Group || 'N/A'}
Type: ${item.Type || 'N/A'}
Color: ${item.Color || 'N/A'}
Usage: ${item.Usage || 'N/A'}
Category: ${item.Master_Category || 'N/A'} / ${item.Sub_Category || 'N/A'}
Season: ${item.Season || 'N/A'}`;
    
    productList.push({
      index: idx + 1,
      id: productId,
      description: description,
      hasImage: existsSync(path.join(datasetImagesPath, `${productId}.jpg`))
    });
    
    // Load and add product image if it exists
    const imagePath = path.join(datasetImagesPath, `${productId}.jpg`);
    if (existsSync(imagePath)) {
      try {
        const imageBuffer = readFileSync(imagePath);
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: imageBuffer.toString('base64'),
          },
        });
      } catch (imageError) {
        console.warn(`Could not read image for product ${productId}:`, imageError);
      }
    }
  }
  
  return {
    parts,
    validProductIds,
    productIdToData,
    productList,
    validIdsList: Array.from(validProductIds)
  };
}

/**
 * Validates and enriches AI recommendations with full product data
 * @param {Array} recommendations - Raw recommendations from AI
 * @param {Set} validProductIds - Set of valid product IDs
 * @param {Map} productIdToData - Map of product ID to product data
 * @returns {Array} Validated and enriched recommendations
 */
function validateAndEnrichRecommendations(recommendations, validProductIds, productIdToData) {
  const validatedRecommendations = [];
  
  for (const rec of recommendations) {
    const productId = rec.id;
    
    // Validate that the ID exists in our valid set
    if (productId && validProductIds.has(productId)) {
      const product = productIdToData.get(productId);
      if (product) {
        validatedRecommendations.push({
          id: product.ID,
          title: product.Product_Title || 'Untitled Product',
          gender: product.Gender_Group || '',
          type: product.Type || '',
          color: product.Color || '',
          usage: product.Usage || '',
          imagePath: `/dataset/images/${product.ID}.jpg`,
          reasoning: rec.reasoning || 'Selected based on your preferences'
        });
      }
    } else {
      console.warn(`Invalid product ID returned by Gemini: ${productId}. Skipping.`);
    }
  }
  
  return validatedRecommendations;
}

// ============================================================================
// OUTFIT VALIDATION (GEMINI)
// ============================================================================

/**
 * POST /api/outfits/validate
 * Body:
 * {
 *   occasion: "casual" | "business" | "formal" | "ethnic" | "sport" | string
 *   outfits: [{ items: [{ name: string, tags?: string[] }] }]
 *   wardrobeItems?: [{ name?: string, tags?: string[] }]
 * }
 * Returns:
 * {
 *   assessments: [{ valid: boolean, reasoning: string, improvements: string[], missingItems: string[] }]
 *   globalSuggestions?: string[]
 * }
 */
app.post('/api/outfits/validate', async (req, res) => {
  const { occasion, outfits, wardrobeItems } = req.body || {};
  try {
    const occasionLower = String(occasion || '').toLowerCase();
    const outfitCount = Array.isArray(outfits) ? outfits.length : 0;
    const outfitSummaries = (Array.isArray(outfits) ? outfits : []).map((o, idx) => {
      const items = Array.isArray(o?.items) ? o.items : [];
      return `Outfit #${idx + 1}: ${items.map((it) => {
        const name = it?.name ? String(it.name) : 'item';
        const tags = Array.isArray(it?.tags) && it.tags.length ? ` [${it.tags.join(', ')}]` : '';
        return `${name}${tags}`;
      }).join(' + ')}`;
    }).join('\n');
    const wardrobeSummary = (Array.isArray(wardrobeItems) ? wardrobeItems : []).map((it) => {
      const name = it?.name ? String(it.name) : 'item';
      const tags = Array.isArray(it?.tags) && it.tags.length ? ` [${it.tags.join(', ')}]` : '';
      return `${name}${tags}`;
    }).slice(0, 50).join('\n');

    const guidance = `
You are a stylist validating whether outfits make sense for a specific occasion.

Occasion: "${occasionLower}"

General heuristics:
- business: structured pieces, suits/blazers, trousers/skirts, dress shirts; neutral colors (black/white/grey/navy).
- casual: comfortable tops (tees, shirts), denim/shorts, sneakers; relaxed outerwear.
- formal: gowns/dresses or suits, heels or dress shoes, refined accessories.
- ethnic: traditional garments (kurta, saree, lehenga, etc.) with appropriate footwear and accessories.
- sport/athletic: sportswear (leggings, shorts), performance tops, athletic shoes.

Wardrobe overview (sample up to 50 items):
${wardrobeSummary || 'None provided'}

Outfits to assess (${outfitCount}):
${outfitSummaries || 'None'}

TASKS:
1) For each outfit, decide if it fits the occasion (valid: true/false).
2) Provide 1-3 sentence reasoning.
3) Provide a list of concrete improvements (color palette or item tweaks).
4) Provide missingItems (if some category/color is clearly needed).
5) If there are no outfits, provide globalSuggestions with the top missing categories or items to build outfits for this occasion.

STRICT JSON OUTPUT:
{
  "assessments": [
    { "valid": true, "reasoning": "string", "improvements": ["..."], "missingItems": ["..."] }
  ],
  "globalSuggestions": ["optional when no outfits or weak wardrobe"]
}
    `.trim();

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent([{ text: guidance }]),
    });
    const text = result.text;
    const parsed = parseJSONFromResponse(text);
    const safe = {
      assessments: Array.isArray(parsed?.assessments) ? parsed.assessments.map((a) => ({
        valid: Boolean(a?.valid),
        reasoning: typeof a?.reasoning === 'string' ? a.reasoning : '',
        improvements: Array.isArray(a?.improvements) ? a.improvements.filter((x) => typeof x === 'string') : [],
        missingItems: Array.isArray(a?.missingItems) ? a.missingItems.filter((x) => typeof x === 'string') : [],
      })) : [],
      globalSuggestions: Array.isArray(parsed?.globalSuggestions) ? parsed.globalSuggestions.filter((x) => typeof x === 'string') : undefined,
    };
    res.json(safe);
  } catch (e) {
    console.error('Outfit validation failed', e);
    res.status(500).json({ assessments: [], globalSuggestions: ['Could not validate outfits. Try again later.'] });
  }
});

/**
 * POST /api/outfits/generate
 * Body:
 * {
 *   occasion: "casual" | "business" | "formal" | "ethnic" | "sport" | string
 *   wardrobeItems: [{ id: string, name?: string, tags?: string[] }]
 * }
 * Returns:
 * {
 *   outfits: [{ itemIds: string[], reasoning?: string }]
 *   missingItems?: string[]
 *   globalSuggestions?: string[]
 * }
 */
app.post('/api/outfits/generate', async (req, res) => {
  const { occasion, wardrobeItems } = req.body || {};
  try {
    const occasionLower = String(occasion || '').toLowerCase();
    const items = Array.isArray(wardrobeItems) ? wardrobeItems : [];
    const validIds = new Set(items.map((it) => String(it?.id || '')));

    // Build wardrobe summary for context
    const listSummary = items.map((it, idx) => {
      const id = String(it?.id || `ID_${idx + 1}`);
      const name = it?.name ? String(it.name) : `Item ${idx + 1}`;
      const tags = Array.isArray(it?.tags) && it.tags.length ? ` [${it.tags.join(', ')}]` : '';
      return `- ${id}: ${name}${tags}`;
    }).slice(0, 100).join('\n');

    // Occasion-specific natural prompt and strict JSON schema
    function getTemplatePrompt(occ) {
      if (occ.includes('formal')) {
        return {
          natural: `Generate an elegant formal outfit suitable for high-end events, ceremonies, or special occasions. Include:
Upwear (blouse, shirt, blazer, suit jacket)
Downwear (formal trousers, skirts) OR a full gown / suit set
Accessories (jewelry, watch, hair accessories)
Shoes (heels, polished dress shoes)
Bag (clutch or mini bag)
Ensure the pieces match the event’s level of sophistication, maintain a cohesive color palette, and briefly explain the overall aesthetic.`,
          schema: `{
  "outfit_type": "formal",
  "upwear": "",
  "downwear": "",
  "full_set_option": "",
  "accessories": [],
  "shoes": "",
  "bag": "",
  "color_palette": "",
  "style_notes": ""
}`,
        };
      }
      if (occ.includes('business')) {
        return {
          natural: `Generate a polished yet comfortable business casual outfit suitable for office work or professional meetings. Include:
Upwear (blouse, shirt, knit top, blazer optional)
Downwear (slacks, midi skirt, tailored trousers)
Accessories (simple jewelry, belt, watch)
Shoes (loafers, low heels, clean sneakers if appropriate)
Bag (tote or structured handbag)
Make the style modern and professional with a cohesive color palette.`,
          schema: `{
  "outfit_type": "business_casual",
  "upwear": "",
  "downwear": "",
  "accessories": [],
  "shoes": "",
  "bag": "",
  "color_palette": "",
  "style_notes": ""
}`,
        };
      }
      if (occ.includes('sport')) {
        return {
          natural: `Generate a functional and stylish sporty/athleisure outfit suitable for workouts or casual active days. Include:
Upwear (sports bra, athletic top, hoodie)
Downwear (leggings, joggers, athletic shorts)
Accessories (cap, fitness watch, gym towel)
Shoes (running shoes, trainers)
Bag (gym bag, backpack)
Ensure the outfit is comfortable, breathable, and the pieces match in color and style.`,
          schema: `{
  "outfit_type": "sporty",
  "upwear": "",
  "downwear": "",
  "accessories": [],
  "shoes": "",
  "bag": "",
  "color_palette": "",
  "style_notes": ""
}`,
        };
      }
      if (occ.includes('party') || occ.includes('club')) {
        return {
          natural: `Generate a bold and stylish party/clubbing outfit suitable for nightlife. Include:
Upwear (crop top, statement top, fitted blouse) OR a party dress
Downwear (mini skirt, leather pants, statement trousers)
Accessories (earrings, layered jewelry, hair accessories)
Shoes (heels, boots)
Bag (small crossbody or clutch)
The outfit should feel confident, eye-catching, and cohesive with a nightlife aesthetic.`,
          schema: `{
  "outfit_type": "party_clubbing",
  "upwear": "",
  "downwear": "",
  "dress_option": "",
  "accessories": [],
  "shoes": "",
  "bag": "",
  "color_palette": "",
  "style_notes": ""
}`,
        };
      }
      // default: casual
      return {
        natural: `Create a cohesive and stylish casual outfit suitable for everyday wear.
PRIMARY COMPOSITION (PREFERRED):
- Upwear: T-shirt, shirt, sweater, hoodie, light jacket, or layered pieces.
- Downwear: Jeans, trousers, skirts, or shorts that match the top.
SECONDARY DETAILS:
- Accessories: optional (watch, necklace, hat, scarf, sunglasses).
- Bag: practical (tote, crossbody, mini backpack).
IMPORTANT CONSTRAINTS:
- Prefer the PRIMARY COMPOSITION (upwear + downwear). Only propose a single-piece dress/one‑piece IF no suitable top+bottom can be formed from the wardrobe.
- Keep a cohesive color palette and briefly explain the overall aesthetic.`,
        schema: `{
  "outfit_type": "casual",
  "upwear": "",
  "downwear": "",
  "dress_option": "",
  "accessories": [],
  "bag": "",
  "color_palette": "",
  "style_notes": ""
}`,
      };
    }

    const tpl = getTemplatePrompt(occasionLower);
    const guidance = `
Wardrobe items (id: name [tags]):
${listSummary || 'None'}

Occasion: "${occasionLower}"

${tpl.natural}

Return STRICT JSON ONLY with this schema:
${tpl.schema}

Additional constraints:
- Prefer components that could plausibly match the wardrobe items listed (by name/tags).
- If a suggested component cannot be matched to any wardrobe item, it is okay, the client will treat it as a missing category recommendation.
    `.trim();

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent([{ text: guidance }]),
    });
    const text = result.text;
    const parsed = parseJSONFromResponse(text);

    // Build a single outfit mapping components to wardrobe items with improved matching
    const colorAliases = {
      grey: 'gray', charcoal: 'gray', silver: 'gray',
      navy: 'blue', indigo: 'blue', teal: 'blue', cyan: 'blue', lightblue: 'blue', 'light-blue': 'blue',
      burgundy: 'red', maroon: 'red',
      rose: 'pink', coral: 'pink',
      olive: 'green', emerald: 'green', mint: 'green',
      violet: 'purple', lavender: 'purple',
      tan: 'brown', khaki: 'brown', beige: 'beige',
      gold: 'gold', golden: 'gold',
      white: 'white', black: 'black', orange: 'orange', yellow: 'yellow', brown: 'brown', pink: 'pink', purple: 'purple', green: 'green', blue: 'blue', red: 'red'
    };
    const typeKeywords = {
      dress: ['dress', 'gown', 'one-piece'],
      upwear: ['tshirt', 't-shirt', 'tee', 'shirt', 'blouse', 'sweater', 'hoodie', 'cardigan', 'jacket', 'blazer', 'coat', 'top'],
      downwear: ['jeans', 'trousers', 'pants', 'slacks', 'skirt', 'shorts', 'wide-leg', 'midi'],
      shoes: ['heels', 'sneakers', 'trainers', 'loafers', 'boots', 'dress shoes', 'flats', 'ballet'],
      bag: ['bag', 'handbag', 'tote', 'backpack', 'clutch', 'crossbody', 'mini bag'],
      accessory: ['watch', 'necklace', 'earrings', 'bracelet', 'ring', 'belt', 'scarf', 'cap', 'hat', 'sunglasses', 'hair']
    };
    function normalizeColorToken(tok) {
      const t = tok.replace(/\s|-/g, '').toLowerCase();
      return colorAliases[t] || tok.toLowerCase();
    }
    function extractTokens(text) {
      return String(text || '')
        .toLowerCase()
        .split(/[^a-z0-9\- ]+/)
        .flatMap(t => t.split(/\s+/))
        .filter(Boolean);
    }
    function intentFromComponent(compText) {
      const tokens = extractTokens(compText);
      const intent = { colors: new Set(), types: new Set() };
      tokens.forEach((t) => {
        const norm = normalizeColorToken(t);
        if (colorAliases[norm] || Object.keys(colorAliases).includes(t)) {
          intent.colors.add(normalizeColorToken(t));
        }
        Object.entries(typeKeywords).forEach(([key, arr]) => {
          if (arr.some(k => t.includes(k) || k.includes(t))) intent.types.add(key);
        });
      });
      return intent;
    }
    function scoreItemAgainstIntent(item, intent, compText) {
      const name = String(item?.name || '').toLowerCase();
      const tags = Array.isArray(item?.tags) ? item.tags.map((t) => String(t).toLowerCase()) : [];
      const tokens = new Set([...extractTokens(name), ...tags.flatMap(extractTokens)]);
      let score = 0;
      // Type/category matching weights
      if (intent.types.has('dress')) {
        if ([...tokens].some(t => typeKeywords.dress.some(k => t.includes(k)))) score += 6;
        else score -= 2;
      }
      if (intent.types.has('upwear')) {
        if ([...tokens].some(t => typeKeywords.upwear.some(k => t.includes(k)))) score += 5;
      }
      if (intent.types.has('downwear')) {
        if ([...tokens].some(t => typeKeywords.downwear.some(k => t.includes(k)))) score += 5;
      }
      if (intent.types.has('shoes')) {
        if ([...tokens].some(t => typeKeywords.shoes.some(k => t.includes(k)))) score += 5;
      }
      if (intent.types.has('bag')) {
        if ([...tokens].some(t => typeKeywords.bag.some(k => t.includes(k)))) score += 5;
      }
      if (intent.types.has('accessory')) {
        if ([...tokens].some(t => typeKeywords.accessory.some(k => t.includes(k)))) score += 4;
      }
      // Color matching weights
      const compTokens = new Set(extractTokens(compText));
      const colorMatches =
        [...intent.colors].filter(c =>
          [...tokens].some(t => t === c || t.includes(c) || c.includes(t))
        ).length;
      score += colorMatches * 3;
      // Direct phrase overlap bonus
      const compLower = String(compText || '').toLowerCase();
      if (compLower && (name.includes(compLower) || compLower.includes(name))) score += 2;
      tags.forEach((t) => { if (compLower.includes(t) || t.includes(compLower)) score += 1; });
      return score;
    }
    function bestMatchId(componentText, usedIds) {
      const comp = String(componentText || '').toLowerCase();
      if (!comp) return null;
      const intent = intentFromComponent(comp);
      // Determine strict sub-type requirements (e.g., heels, loafers, clutch, blazer, dress)
      const requiredTokens = new Set();
      Object.values(typeKeywords).forEach((arr) => {
        arr.forEach((kw) => {
          if (comp.includes(kw)) requiredTokens.add(kw);
        });
      });
      let best = null;
      let bestScore = 0;
      for (const it of items) {
        const id = String(it?.id || '');
        if (!id || usedIds.has(id)) continue;
        const name = String(it?.name || '').toLowerCase();
        const tags = Array.isArray(it?.tags) ? it.tags.map((t) => String(t).toLowerCase()) : [];
        const itemTokens = new Set([...extractTokens(name), ...tags.flatMap(extractTokens)]);
        // Hard requirement: if comp mentions any specific sub-type tokens, the item must include at least one
        if (requiredTokens.size > 0) {
          const satisfied = [...requiredTokens].some((kw) =>
            [...itemTokens].some((t) => t.includes(kw) || kw.includes(t))
          );
          if (!satisfied) continue; // do not map approximate substitutes; mark as missing later
        }
        const s = scoreItemAgainstIntent(it, intent, comp);
        if (s > bestScore) { bestScore = s; best = id; }
      }
      return bestScore > 0 ? best : null;
    }

    const components = [];
    if (parsed) {
      const outfitType = String(parsed?.outfit_type || '').toLowerCase();
      const up = parsed.upwear;
      const down = parsed.downwear;
      const full = parsed.full_set_option || parsed.dress_option;
      const shoes = parsed.shoes;
      const bag = parsed.bag;
      const acc = Array.isArray(parsed.accessories) ? parsed.accessories : [];
      // Selection policy:
      // - formal, party/clubbing: prefer full/dress when provided; do NOT include up/down in that case
      // - casual: prefer up+down; only use dress_option if up/down both missing
      // - business/sporty: prefer up+down
      const isFormalish = occasionLower.includes('formal') || outfitType.includes('formal') ||
                          occasionLower.includes('party') || occasionLower.includes('club') ||
                          outfitType.includes('party') || outfitType.includes('clubbing');
      const isCasualish = occasionLower.includes('casual') || outfitType.includes('casual');
      if (isFormalish) {
        if (full) {
          components.push(full);
        } else {
          if (up) components.push(up);
          if (down) components.push(down);
        }
      } else if (isCasualish) {
        if (up || down) {
          if (up) components.push(up);
          if (down) components.push(down);
        } else if (full) {
          components.push(full);
        }
      } else {
        // business, sporty, default
        if (up) components.push(up);
        if (down) components.push(down);
        if (!up && !down && full) components.push(full);
      }
      if (Array.isArray(acc)) components.push(...acc);
      if (shoes) components.push(shoes);
      if (bag) components.push(bag);
    }

    const used = new Set();
    const mappedIds = [];
    const missingItems = [];
    for (const comp of components) {
      const id = bestMatchId(comp, used);
      if (id && validIds.has(id) && !used.has(id)) {
        used.add(id);
        mappedIds.push(id);
      } else {
        // keep the textual component as a missing suggestion
        const textComp = String(comp || '').trim();
        if (textComp) missingItems.push(textComp);
      }
    }

    const reasoning = typeof parsed?.style_notes === 'string' ? parsed.style_notes : '';
    const outfits = mappedIds.length >= 2 ? [{ itemIds: mappedIds, reasoning }] : [];
    const globalSuggestions = [];
    if (Array.isArray(parsed?.color_palette) && parsed.color_palette.length) {
      // ignore; color_palette is a string per template; we won't surface separately
    }
    // Persist to store by occasion
    try {
      const storeRaw = existsSync(wardrobeOutfitsPath) ? readFileSync(wardrobeOutfitsPath, 'utf-8') : '{}';
      const store = JSON.parse(storeRaw || '{}');
      store[occasionLower] = {
        outfits,
        missingItems,
        globalSuggestions,
        updatedAt: new Date().toISOString(),
      };
      writeFileSync(wardrobeOutfitsPath, JSON.stringify(store, null, 2), 'utf-8');
    } catch (persistErr) {
      console.warn('Could not persist outfits store', persistErr);
    }
    res.json({ outfits, missingItems, globalSuggestions });
  } catch (e) {
    console.error('Outfit generation failed', e);
    res.status(500).json({ outfits: [], missingItems: [], globalSuggestions: ['Could not generate outfits. Try again later.'] });
  }
});

/**
 * GET /api/outfits/store
 * Query: occasion=casual|business|formal|sporty
 * Returns saved outfits for the occasion (if present)
 */
app.get('/api/outfits/store', (req, res) => {
  try {
    const occ = String(req.query?.occasion || '').toLowerCase();
    const storeRaw = existsSync(wardrobeOutfitsPath) ? readFileSync(wardrobeOutfitsPath, 'utf-8') : '{}';
    const store = JSON.parse(storeRaw || '{}');
    if (occ && store[occ]) {
      return res.json(store[occ]);
    }
    // Return empty if not found
    return res.json({ outfits: [], missingItems: [], globalSuggestions: [] });
  } catch (e) {
    console.error('Read outfits store failed', e);
    res.status(500).json({ outfits: [], missingItems: [], globalSuggestions: [] });
  }
});

/**
 * Derive dataset attributes from analyzed image items (tags and names)
 * @param {Array<{name?:string,tags?:string[]}>} items
 * @returns {{colors?: string[], articleTypes?: string[]}}
 */
function attributesFromImageItems(items = []) {
  const colorsSet = new Set();
  const typesSet = new Set();
  const colorMap = {
    'navy': 'blue', 'indigo': 'blue', 'teal': 'blue', 'cyan': 'blue',
    'maroon': 'red', 'burgundy': 'red', 'rose': 'pink', 'coral': 'pink',
    'olive': 'green', 'mint': 'green', 'emerald': 'green',
    'violet': 'purple', 'lavender': 'purple',
    'charcoal': 'grey', 'gray': 'grey', 'silver': 'grey',
    'tan': 'brown', 'khaki': 'brown', 'beige': 'white', 'ivory': 'white', 'cream': 'white',
    'gold': 'yellow', 'amber': 'yellow', 'peach': 'orange'
  };
  const allowedColors = new Set(['black','white','blue','red','green','yellow','purple','orange','grey','brown','pink']);
  const directStyleMap = {
    'shirt': ['Shirts', 'Tshirts'],
    'tshirt': ['Tshirts', 'Shirts'],
    't-shirt': ['Tshirts', 'Shirts'],
    'tee': ['Tshirts'],
    'jeans': ['Jeans'],
    'pants': ['Trousers', 'Jeans'],
    'trousers': ['Trousers'],
    'dress': ['Dresses'],
    'jacket': ['Jackets'],
    'coat': ['Coats'],
    'blazer': ['Blazers'],
    'sweater': ['Sweaters'],
    'sweatshirt': ['Sweatshirts'],
    'hoodie': ['Sweatshirts'],
    'shorts': ['Shorts'],
    'top': ['Tops'],
    'skirt': ['Skirts'],
    'watch': ['Watches'],
  };
  const pushColorsFromToken = (tok) => {
    const lower = tok.toLowerCase();
    const mapped = colorMap[lower] || lower;
    if (allowedColors.has(mapped)) colorsSet.add(mapped);
  };
  const pushTypesFromToken = (tok) => {
    const lower = tok.toLowerCase();
    Object.keys(directStyleMap).forEach((k) => {
      if (lower.includes(k) || k.includes(lower)) {
        directStyleMap[k].forEach((t) => typesSet.add(t));
      }
    });
  };
  const tokenize = (s) => (s || '').toLowerCase().split(/[^\w]+/).filter(Boolean);
  items.forEach((it) => {
    const tokens = new Set([...(it.tags || []), ...tokenize(it.name || '')]);
    tokens.forEach((tok) => {
      pushColorsFromToken(tok);
      pushTypesFromToken(tok);
    });
  });
  const out = {};
  if (colorsSet.size > 0) out.colors = Array.from(colorsSet);
  if (typesSet.size > 0) out.articleTypes = Array.from(typesSet);
  return out;
}

/**
 * POST /api/recommend
 * Generates product recommendations based on user query and preferences
 * Uses AI to analyze filtered products and select best matches
 */
app.post('/api/recommend', async (req, res) => {
  const { query, imageItems, ignorePreferences } = req.body;
  
  if (!query) {
    return res.status(400).json({ error: 'Query is required' });
  }
  
  try {
    // Step 1: Extract attributes from query using AI
    const extractedAttributes = await extractAttributesFromQuery(
      query,
      ignorePreferences ? {} : (aggregatedProfile.preferences || {})
    );
    
    // Step 2: Also check query directly for article type keywords (fallback)
    const directArticleTypes = extractArticleTypesFromKeywords(query);
    
    // Step 2.5: Attributes from analyzed images (if provided)
    const imageDerived = Array.isArray(imageItems) ? attributesFromImageItems(imageItems) : {};
    
    // Step 3: Combine extracted attributes with existing preferences (image attributes take priority)
    const existingAttributes = ignorePreferences
      ? {}
      : mapPreferencesToDatasetAttributes(aggregatedProfile.preferences);
    const datasetAttributes = {
      gender: extractedAttributes.gender || existingAttributes.gender,
      usage: extractedAttributes.usage || existingAttributes.usage,
      colors: [
        ...(imageDerived.colors || []),
        ...(extractedAttributes.colors || []),
        ...(existingAttributes.colors || [])
      ]
        .filter((v, i, a) => a.indexOf(v) === i), // Remove duplicates
      articleTypes: [
        ...(imageDerived.articleTypes || []),
        ...directArticleTypes,
        ...(extractedAttributes.articleTypes || []),
        ...(existingAttributes.articleTypes || [])
      ]
        .filter((v, i, a) => a.indexOf(v) === i), // Remove duplicates
    };
    
    console.log('Filtering with attributes:', JSON.stringify(datasetAttributes, null, 2));
    
    // Step 4: Filter dataset based on attributes
    const filteredDataset = filterDataset(datasetAttributes);
    console.log(`Filtered dataset size: ${filteredDataset.length}`);
    
    // Step 5: If no results, return early with questions
    if (filteredDataset.length === 0) {
      return res.json({
        hasEnoughInfo: false,
        recommendations: [],
        questions: [
          'What gender are you shopping for? (Men/Women/Boys/Girls)',
          'What occasion are you looking for? (Casual/Formal/Ethnic)'
        ],
        reasoning: 'I need more information to find products that match your preferences.'
      });
    }
    
    // Step 6: Prepare products for AI analysis (limit to 50 for API limits)
    const productsToAnalyze = filteredDataset.slice(0, 50);
    const { parts, validProductIds, productIdToData, productList, validIdsList } = 
      prepareProductsForAI(productsToAnalyze);
    
    // Step 7: Build prompt for AI to select best recommendations
    const recommendationPrompt = `
You are a fashion recommendation assistant. The user has requested: "${query}"

User's current preferences:
${ignorePreferences ? '{}' : JSON.stringify(aggregatedProfile.preferences || {}, null, 2)}

User's semantic notes:
${ignorePreferences ? 'None' : (aggregatedProfile.notes.length ? aggregatedProfile.notes.join(' | ') : 'None')}

I have filtered ${filteredDataset.length} products from the dataset. Below are ${productsToAnalyze.length} products with their descriptions and images:

${productList.map(p => p.description).join('\n\n')}

CRITICAL CONSTRAINTS:
1. You MUST ONLY return product IDs from this exact list: ${JSON.stringify(validIdsList)}
2. You CANNOT create, modify, or hallucinate product IDs
3. You MUST use the exact Product ID strings as shown above (e.g., "${validIdsList[0] || 'EXAMPLE_ID'}")
4. Return 3-5 product IDs that best match the user's request

TASK:
Analyze the user's request and preferences, then review the product images and descriptions above.
Select 3-5 best products that match the user's request and preferences.
Consider: style, color, occasion, gender, and overall fit with user preferences.

OUTPUT STRICTLY AS JSON WITH THIS EXACT STRUCTURE (NO OTHER FIELDS):
{
  "recommendations": [
    {
      "id": "EXACT_PRODUCT_ID_FROM_VALID_LIST_ABOVE",
      "reasoning": "why this product matches the user's request"
    }
  ],
  "reasoning": "Brief overall explanation of your recommendations"
}

VALID PRODUCT IDs YOU CAN USE (ONLY THESE):
${validIdsList.map((id, i) => `${i + 1}. ${id}`).join('\n')}

Remember: The "id" field MUST be one of the exact Product IDs listed above. Do not modify or create new IDs.`;

    parts.push({ text: recommendationPrompt });
    
    // Step 8: Call AI to analyze products and select recommendations
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: createUserContent(parts),
    });
    
    const responseText = result.text;
    let parsed = {};
    
    // Step 9: Parse AI response
    try {
      parsed = parseJSONFromResponse(responseText);
    } catch (parseError) {
      console.warn("Could not parse JSON from Gemini response", parseError);
      return res.status(500).json({ error: 'Failed to parse AI response' });
    }
    
    // Step 10: Validate and enrich recommendations
    if (parsed.recommendations && Array.isArray(parsed.recommendations)) {
      parsed.recommendations = validateAndEnrichRecommendations(
        parsed.recommendations,
        validProductIds,
        productIdToData
      );
    } else {
      parsed.recommendations = [];
    }
    
    // Step 11: Set response flags
    parsed.hasEnoughInfo = true;
    if (!parsed.recommendations || parsed.recommendations.length === 0) {
      parsed.hasEnoughInfo = false;
      parsed.questions = [
        'Could you provide more details about what you\'re looking for?',
        'What specific style or occasion are you shopping for?'
      ];
    }
    
    res.json(parsed);
    
  } catch (error) {
    console.error('Recommendation error:', error);
    res.status(500).json({ error: 'Failed to generate recommendation' });
  }
});

// ============================================================================
// SERVER STARTUP
// ============================================================================

app.listen(port, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
