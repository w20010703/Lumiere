function WardrobeUpload() {
  const [items, setItems] = React.useState([]);
  const [isDragging, setIsDragging] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState('');
  const fileInputRef = React.useRef(null);
  const [selectedFiles, setSelectedFiles] = React.useState([]);
  const currentView = 'wardrobe';
  const [selectedOccasion, setSelectedOccasion] = React.useState('casual'); // casual | business | formal | sporty
  const [outfits, setOutfits] = React.useState([]);
  const [building, setBuilding] = React.useState(false);
  const [globalSuggestions, setGlobalSuggestions] = React.useState([]);
  const [missingItems, setMissingItems] = React.useState([]);
  const [bootstrapped, setBootstrapped] = React.useState(false);

  React.useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch('/api/wardrobe');
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.items)) {
          setItems(data.items);
        }
      } catch {
        // ignore; show empty state
      }
    };
    load();
  }, []);

  const handleChooseClick = () => {
    fileInputRef.current?.click();
  };

  const queueFiles = (files) => {
    const list = Array.from(files || []).filter(f => f.type.startsWith('image/'));
    if (list.length === 0) return;
    setSelectedFiles(prev => [...prev, ...list]);
    setError('');
  };

  const uploadQueued = async () => {
    if (selectedFiles.length === 0) return;
    const formData = new FormData();
    selectedFiles.forEach((f) => formData.append('files', f));
    setUploading(true);
    setError('');
    try {
      const res = await fetch('/api/wardrobe/upload', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || 'Upload failed');
      }
      const data = await res.json();
      if (Array.isArray(data.items)) {
        setItems(prev => [...data.items, ...prev]);
        setSelectedFiles([]);
        if (fileInputRef.current) fileInputRef.current.value = '';
        // After upload, generate and save outfits for ALL occasions
        try {
          const wardrobeRes = await fetch('/api/wardrobe');
          const wardrobeJson = await wardrobeRes.json();
          const current = Array.isArray(wardrobeJson.items) ? wardrobeJson.items : [];
          await (async () => {
            const occasions = ['casual', 'business', 'formal', 'sporty'];
            for (const occ of occasions) {
              await fetch('/api/outfits/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  occasion: occ,
                  wardrobeItems: current.map((it) => ({ id: it.id, name: it.name, tags: Array.isArray(it.tags) ? it.tags : [] })),
                }),
              });
            }
            // Reload current occasion view
            await loadSavedOutfits();
          })();
        } catch {
          // ignore
        }
      }
    } catch (e) {
      setError(e.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  // ---------------- Outfit Builder ----------------
  function toLowerTags(item) {
    return (Array.isArray(item.tags) ? item.tags : []).map((t) => String(t).toLowerCase().trim());
  }
  function itemHasAnyTag(item, tagList) {
    const tags = toLowerTags(item);
    return tagList.some((t) => tags.includes(t));
  }
  function getCategory(item) {
    const tags = toLowerTags(item);
    if (itemHasAnyTag(item, ['dress', 'gown', 'wrap dress'])) return 'dress';
    if (itemHasAnyTag(item, ['jacket', 'coat', 'blazer', 'cardigan', 'sweater', 'sweatshirt', 'hoodie'])) return 'outerwear';
    if (itemHasAnyTag(item, ['jeans', 'pants', 'trousers', 'shorts', 'skirt', 'wide-leg'])) return 'bottom';
    if (itemHasAnyTag(item, ['tshirt', 't-shirt', 'tee', 'shirt', 'top', 'camisole', 'crop top'])) return 'top';
    if (itemHasAnyTag(item, ['sneakers', 'heels', 'loafers', 'boots', 'shoes', 'sandals'])) return 'shoes';
    if (itemHasAnyTag(item, ['handbag', 'bag', 'watch', 'necklace', 'earrings', 'belt', 'scarf'])) return 'accessory';
    // fallback: guess from name
    const name = String(item.name || '').toLowerCase();
    if (name.includes('dress')) return 'dress';
    if (name.includes('jacket') || name.includes('coat') || name.includes('blazer') || name.includes('cardigan')) return 'outerwear';
    if (name.includes('jeans') || name.includes('pants') || name.includes('trousers') || name.includes('shorts') || name.includes('skirt')) return 'bottom';
    if (name.includes('shirt') || name.includes('tshirt') || name.includes('t-shirt') || name.includes('top') || name.includes('camisole')) return 'top';
    if (name.includes('sneakers') || name.includes('heels') || name.includes('loafers') || name.includes('boots') || name.includes('shoes') || name.includes('sandals')) return 'shoes';
    if (name.includes('bag') || name.includes('watch') || name.includes('scarf') || name.includes('belt')) return 'accessory';
    return 'other';
  }
  function categorize(itemsList) {
    const cat = { tops: [], bottoms: [], outerwear: [], dresses: [], shoes: [], accessories: [] };
    itemsList.forEach((it) => {
      const c = getCategory(it);
      if (c === 'top') cat.tops.push(it);
      else if (c === 'bottom') cat.bottoms.push(it);
      else if (c === 'outerwear') cat.outerwear.push(it);
      else if (c === 'dress') cat.dresses.push(it);
      else if (c === 'shoes') cat.shoes.push(it);
      else if (c === 'accessory') cat.accessories.push(it);
    });
    return cat;
  }
  function pickN(list, n, startOffset = 0) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const result = [];
    for (let i = 0; i < n; i++) {
      const idx = (i + startOffset) % list.length;
      result.push(list[idx]);
    }
    return result;
  }
  function buildOutfitsForOccasion(occasion, itemsList) {
    const cat = categorize(itemsList);
    const results = [];
    // We'll try to build up to 6 outfits varying by offset
    for (let offset = 0; offset < 6; offset++) {
      let outfit = [];
      if (occasion === 'casual') {
        if (cat.dresses.length > 0) {
          outfit = [
            ...pickN(cat.dresses, 1, offset),
            ...pickN(cat.shoes, 1, offset),
            ...pickN(cat.accessories, 1, offset),
          ];
          if (cat.outerwear.length > 0) outfit = [...outfit, ...pickN(cat.outerwear, 1, offset)];
        } else {
          outfit = [
            ...pickN(cat.tops, 1, offset),
            ...pickN(cat.bottoms, 1, offset),
            ...pickN(cat.shoes, 1, offset),
            ...pickN(cat.accessories, 1, offset),
          ];
          if (cat.outerwear.length > 0) outfit = [...outfit, ...pickN(cat.outerwear, 1, offset)];
        }
      } else if (occasion === 'business') {
        const tops = cat.tops.filter((it) => itemHasAnyTag(it, ['shirt', 'blazer']) || String(it.name || '').toLowerCase().includes('shirt'));
        const bottoms = cat.bottoms.filter((it) => itemHasAnyTag(it, ['trousers', 'pants']) || String(it.name || '').toLowerCase().includes('trous'));
        const jacket = cat.outerwear.filter((it) => itemHasAnyTag(it, ['blazer', 'coat', 'jacket']));
        const shoes = cat.shoes.filter((it) => !itemHasAnyTag(it, ['sneakers']));
        outfit = [
          ...pickN(tops.length ? tops : cat.tops, 1, offset),
          ...pickN(bottoms.length ? bottoms : cat.bottoms, 1, offset),
          ...pickN(jacket.length ? jacket : cat.outerwear, 1, offset),
          ...pickN(shoes.length ? shoes : cat.shoes, 1, offset),
        ];
        if (cat.accessories.length > 0) outfit = [...outfit, ...pickN(cat.accessories, 1, offset)];
      } else if (occasion === 'formal') {
        if (cat.dresses.length > 0) {
          const heels = cat.shoes.filter((it) => itemHasAnyTag(it, ['heels']));
          outfit = [
            ...pickN(cat.dresses, 1, offset),
            ...pickN(heels.length ? heels : cat.shoes, 1, offset),
          ];
          if (cat.outerwear.length > 0) outfit = [...outfit, ...pickN(cat.outerwear, 1, offset)];
          if (cat.accessories.length > 0) outfit = [...outfit, ...pickN(cat.accessories, 1, offset)];
        } else {
          // fallback to business-like
          const shoes = cat.shoes.filter((it) => !itemHasAnyTag(it, ['sneakers']));
          outfit = [
            ...pickN(cat.tops, 1, offset),
            ...pickN(cat.bottoms, 1, offset),
            ...pickN(cat.outerwear, 1, offset),
            ...pickN(shoes.length ? shoes : cat.shoes, 1, offset),
          ];
        }
      } else if (occasion === 'ethnic') {
        const ethnicTop = itemsList.filter((it) => itemHasAnyTag(it, ['kurta', 'kurtis', 'sari', 'lehenga']));
        if (ethnicTop.length > 0) {
          outfit = [...pickN(ethnicTop, 1, offset), ...pickN(cat.shoes, 1, offset)];
          if (cat.accessories.length > 0) outfit = [...outfit, ...pickN(cat.accessories, 1, offset)];
        } else {
          // fallback casual
          outfit = [
            ...pickN(cat.tops, 1, offset),
            ...pickN(cat.bottoms, 1, offset),
            ...pickN(cat.shoes, 1, offset),
          ];
        }
      }
      // Ensure unique items inside an outfit
      const seen = new Set();
      const dedup = outfit.filter((it) => {
        const key = it.id || it.name || it.imageUrl;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (dedup.length >= 2) {
        results.push(dedup);
      }
    }
    return results.slice(0, 6);
  }
  function recomputeOutfits(nextOccasion) {
    const occ = nextOccasion || selectedOccasion;
    const built = buildOutfitsForOccasion(occ, items);
    setOutfits(built);
  }
  // Load saved outfits for current occasion; only generate if empty or after upload
  async function loadSavedOutfits() {
    try {
      setBuilding(true);
      setOutfits([]);
      setGlobalSuggestions([]);
      setMissingItems([]);
      const res = await fetch(`/api/outfits/store?occasion=${encodeURIComponent(selectedOccasion)}`);
      const data = await res.json();
      if (res.ok && data && Array.isArray(data.outfits) && data.outfits.length > 0) {
        const idToItem = new Map(items.map((it) => [String(it.id), it]));
        const built = data.outfits.map((o) => {
          const composed = (Array.isArray(o.itemIds) ? o.itemIds : []).map((id) => idToItem.get(String(id))).filter(Boolean);
          return { items: composed, reasoning: o?.reasoning || '' };
        }).filter((obj) => Array.isArray(obj.items) && obj.items.length >= 2);
        setOutfits(built);
        setGlobalSuggestions(Array.isArray(data.globalSuggestions) ? data.globalSuggestions : []);
        setMissingItems(Array.isArray(data.missingItems) ? data.missingItems : []);
        setBuilding(false);
        return true;
      }
    } catch {
      // fall through to generate
    }
    setBuilding(false);
    return false;
  }
  async function generateAndSaveOutfits(currentItems) {
    try {
      setBuilding(true);
      setOutfits([]);
      setGlobalSuggestions([]);
      setMissingItems([]);
      const payload = {
        occasion: selectedOccasion,
        wardrobeItems: currentItems.map((it) => ({ id: it.id, name: it.name, tags: Array.isArray(it.tags) ? it.tags : [] })),
      };
      const res = await fetch('/api/outfits/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        const idToItem = new Map(currentItems.map((it) => [String(it.id), it]));
        const built = (Array.isArray(data.outfits) ? data.outfits : []).map((o) => {
          const composed = (Array.isArray(o.itemIds) ? o.itemIds : []).map((id) => idToItem.get(String(id))).filter(Boolean);
          return { items: composed, reasoning: o?.reasoning || '' };
        }).filter((obj) => Array.isArray(obj.items) && obj.items.length >= 2);
        setOutfits(built);
        setGlobalSuggestions(Array.isArray(data.globalSuggestions) ? data.globalSuggestions : []);
        setMissingItems(Array.isArray(data.missingItems) ? data.missingItems : []);
      } else {
        setGlobalSuggestions(['Could not build outfits right now.']);
      }
    } catch {
      setGlobalSuggestions(['Could not build outfits right now.']);
    } finally {
      setBuilding(false);
    }
  }
  // On occasion change, load saved; generate only if empty
  React.useEffect(() => {
    (async () => {
      const loaded = await loadSavedOutfits();
      if (!loaded && items.length > 0) {
        await generateAndSaveOutfits(items);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOccasion]);

  // On initial load, ensure all four occasions are generated if store is empty
  React.useEffect(() => {
    if (bootstrapped) return;
    (async () => {
      try {
        const occasions = ['casual', 'business', 'formal', 'sporty'];
        let anyEmpty = false;
        for (const occ of occasions) {
          const res = await fetch(`/api/outfits/store?occasion=${encodeURIComponent(occ)}`);
          const data = await res.json();
          if (!res.ok || !data || !Array.isArray(data.outfits) || data.outfits.length === 0) {
            anyEmpty = true;
          }
        }
        if (anyEmpty) {
          // Build for all occasions based on current items
          const current = items;
          for (const occ of occasions) {
            await fetch('/api/outfits/generate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                occasion: occ,
                wardrobeItems: current.map((it) => ({ id: it.id, name: it.name, tags: Array.isArray(it.tags) ? it.tags : [] })),
              }),
            });
          }
          await loadSavedOutfits();
        }
      } catch {
        // ignore
      } finally {
        setBootstrapped(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="border-b border-gray-200 bg-white sticky top-0 z-10">
        <div className="container mx-auto px-4 py-4">
          <h1 className="text-2xl font-bold text-gray-900">Wardrobe</h1>
          <p className="text-sm text-gray-500 mt-1">Upload your items to avoid duplicates</p>
          <div className="mt-3 flex items-center gap-2">
            <a
              href="/?view=preferences"
              className={`text-sm px-3 py-1.5 rounded-md border ${currentView === 'preferences' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
            >
              Preferences
            </a>
            <a
              href="/?view=shop"
              className={`text-sm px-3 py-1.5 rounded-md border ${currentView === 'shop' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
            >
              Shop
            </a>
            <a
              href="/?view=wardrobe"
              className={`text-sm px-3 py-1.5 rounded-md border ${currentView === 'wardrobe' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
            >
              Wardrobe
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="container mx-auto px-4 py-6 max-w-4xl space-y-6">
          {/* Uploader */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 md:p-6">
            <div
              className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${isDragging ? 'border-gray-900 bg-gray-50' : 'border-gray-300'}`}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer?.files?.length) {
                  queueFiles(e.dataTransfer.files);
                }
              }}
            >
              <div className="text-gray-900 font-medium mb-2">Upload wardrobe items</div>
              <p className="text-gray-500 text-sm mb-4">Drag & drop or choose images</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    queueFiles(e.target.files);
                    e.currentTarget.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={handleChooseClick}
                className="inline-flex items-center justify-center rounded-md bg-gray-900 text-white px-4 py-2 text-sm hover:bg-gray-800"
              >
                Choose images
              </button>
            </div>
            {selectedFiles.length > 0 && (
              <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
                <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded">
                  {selectedFiles.length} image{selectedFiles.length > 1 ? 's' : ''} selected
                </span>
                {selectedFiles.map((file, index) => (
                  <div key={`${file.name}-${index}`} className="flex-shrink-0 flex items-center gap-1 bg-gray-100 rounded-full pl-2 pr-1 py-0.5 border border-gray-200">
                    <span className="text-[11px] text-gray-700 truncate max-w-[120px]">{file.name}</span>
                    <button
                      type="button"
                      aria-label="Remove"
                      className="p-1 text-gray-400 hover:text-gray-600"
                      onClick={() => setSelectedFiles(prev => prev.filter((_, i) => i !== index))}
                    >
                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Selected files preview */}
            {selectedFiles.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm text-gray-700">{selectedFiles.length} file(s) selected</div>
                  <button
                    type="button"
                    onClick={() => setSelectedFiles([])}
                    className="text-xs text-gray-500 hover:text-gray-700"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {selectedFiles.map((file, i) => (
                    <div key={`${file.name}-${i}`} className="flex-shrink-0 w-28">
                      <div className="aspect-square bg-gray-100 rounded-lg overflow-hidden border border-gray-200">
                        <img
                          src={URL.createObjectURL(file)}
                          alt={file.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="mt-1 text-[10px] text-gray-600 truncate">{file.name}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={uploadQueued}
                    className="inline-flex items-center justify-center rounded-md bg-gray-900 text-white px-4 py-2 text-sm hover:bg-gray-800 disabled:bg-gray-300"
                  >
                    {uploading ? 'Uploading...' : 'Upload'}
                  </button>
                </div>
              </div>
            )}

            {error && <div className="mt-3 text-sm text-red-600">{error}</div>}
          </div>

          {/* Items grid */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 md:p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-gray-900 text-base font-semibold">Your Items</h2>
                <p className="text-gray-500 text-sm">{items.length} item(s)</p>
              </div>
            </div>
            {items.length === 0 ? (
              <div className="text-sm text-gray-500">No items yet. Upload to get started.</div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {items.map((item, idx) => (
                  <div key={item.id || idx} className="border border-gray-200 rounded-lg overflow-hidden">
                    <div className="aspect-square bg-gray-100">
                      <img
                        src={item.imageUrl}
                        alt={item.name || 'Wardrobe item'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2">
                      <div className="text-xs text-gray-900 truncate">{item.name || `Item ${idx + 1}`}</div>
                      {item.tags && Array.isArray(item.tags) && item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {item.tags.map((t, i) => (
                            <span key={i} className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-700 rounded">
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Outfit Builder */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 md:p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-gray-900 text-base font-semibold">Outfit Suggestions</h2>
                <p className="text-gray-500 text-sm">Build outfits from your wardrobe for any occasion</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setSelectedOccasion('casual'); }}
                  className={`text-xs px-2.5 py-1.5 rounded-md border ${selectedOccasion === 'casual' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                >
                  Casual
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedOccasion('business'); }}
                  className={`text-xs px-2.5 py-1.5 rounded-md border ${selectedOccasion === 'business' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                >
                  Business
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedOccasion('formal'); }}
                  className={`text-xs px-2.5 py-1.5 rounded-md border ${selectedOccasion === 'formal' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                >
                  Formal
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedOccasion('sporty'); }}
                  className={`text-xs px-2.5 py-1.5 rounded-md border ${selectedOccasion === 'sporty' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                >
                  Sporty
                </button>
                {/* No manual AI button; outfits are AI-built automatically */}
              </div>
            </div>
            {(building) ? (
              <div className="py-6 flex justify-center">
                <div className="flex flex-col items-center justify-center space-y-2">
                  <LoadingSpinner size="lg" className="text-gray-600" />
                  <p className="text-gray-600 text-sm">Building outfits from your wardrobe...</p>
                </div>
              </div>
            ) : outfits.length === 0 ? (
              <div className="text-sm text-gray-500">
                Not enough items to build outfits.
                {globalSuggestions && globalSuggestions.length > 0 ? (
                  <div className="mt-2">
                    <div className="text-xs text-gray-900 mb-1">Suggestions:</div>
                    <div className="flex flex-wrap gap-1">
                      {globalSuggestions.map((s, i) => (
                        <span key={i} className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-700 rounded">{s}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {missingItems && missingItems.length > 0 ? (
                  <div className="mt-2">
                    <div className="text-xs text-gray-900 mb-1">Missing items:</div>
                    <div className="flex flex-wrap gap-1">
                      {missingItems.map((m, i) => (
                        <span key={i} className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-700 rounded">{m}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {outfits.map((outfit, oi) => (
                  <div key={oi} className="border border-gray-200 rounded-lg p-3">
                    <div className="flex items-start gap-2 overflow-x-auto">
                      {outfit.items.map((it, ii) => (
                        <div key={ii} className="w-16 h-16 rounded-md overflow-hidden border border-gray-200 bg-gray-100 flex-shrink-0">
                          <img
                            src={it.imageUrl}
                            alt={it.name || 'Wardrobe item'}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ))}
                    </div>
                    <div className="mt-2">
                      <div className="text-xs text-gray-900 font-medium">Look #{oi + 1}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {outfit.items.map((it, ii) => (
                          <span key={ii} className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-700 rounded">
                            {it.name || 'Item'}
                          </span>
                        ))}
                      </div>
                      {outfit.reasoning && (
                        <div className="mt-2 text-xs text-gray-700">
                          <div className="mt-1">{outfit.reasoning}</div>
                        </div>
                      )}
                      {/* Show global missing items even when outfits exist */}
                      {oi === 0 && missingItems && missingItems.length > 0 && (
                        <div className="mt-2 border border-red-300 rounded p-2">
                          <div className="text-xs text-red-800 mb-1">Missing items:</div>
                          <div className="flex flex-wrap gap-1">
                            {missingItems.map((m, i) => (
                              <span key={i} className="text-[10px] px-1.5 py-0.5 bg-red-50 text-red-800 border border-red-200 rounded">{m}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

window.WardrobeUpload = WardrobeUpload;



