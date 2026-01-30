function ShopPage() {
  const [selectedFiles, setSelectedFiles] = React.useState([]);
  const [recommendations, setRecommendations] = React.useState(null);
  const [recommendationReasoning, setRecommendationReasoning] = React.useState('');
  const [recommendationLoading, setRecommendationLoading] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [wardrobeItems, setWardrobeItems] = React.useState([]);
  const [recSimilarMap, setRecSimilarMap] = React.useState({});
  const [preflightSimilar, setPreflightSimilar] = React.useState([]);
  const [imageAnalysis, setImageAnalysis] = React.useState([]);
  const [selectedAnalysisIndex, setSelectedAnalysisIndex] = React.useState(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [marketItems, setMarketItems] = React.useState([]);
  const [marketError, setMarketError] = React.useState('');
  const fileInputRef = React.useRef(null);
  const resultsRef = React.useRef(null);
  const currentView = 'shop';

  React.useEffect(() => {
    const fetchWardrobe = async () => {
      try {
        const r = await fetch('/api/wardrobe');
        if (r.ok) {
          const d = await r.json();
          setWardrobeItems(Array.isArray(d.items) ? d.items : []);
        }
      } catch { /* ignore */ }
    };
    fetchWardrobe();
  }, []);

  const handleFileChange = (event) => {
    setSelectedFiles(Array.from(event.target.files));
    setFormError('');
  };

  const queueFiles = (files) => {
    const list = Array.from(files || []).filter(f => f.type.startsWith('image/'));
    if (list.length === 0) return;
    setSelectedFiles(prev => [...prev, ...list]);
    setFormError('');
  };

  const toTags = (value) => {
    if (!value || typeof value !== 'string') return [];
    return value.toLowerCase().split(/[^\w]+/).filter(Boolean);
    };
  const recToTagSet = (rec) => {
    const tags = [];
    if (rec.type) tags.push(...toTags(rec.type));
    if (rec.color) tags.push(...toTags(rec.color));
    return new Set(tags);
  };
  const wardrobeItemToTagSet = (item) => {
    const tags = Array.isArray(item.tags) ? item.tags.map(t => (t || '').toLowerCase().trim()).filter(Boolean) : [];
    if (item.name) {
      tags.push(...toTags(item.name));
    }
    return new Set(tags);
  };
  const hasSimilarity = (recTags, itemTags) => {
    const recArr = Array.from(recTags);
    let overlap = 0;
    let typeHit = false;
    for (const t of recArr) {
      if (itemTags.has(t)) {
        overlap += 1;
        if (['tshirt','shirt','jeans','dress','jacket','coat','blazer','sweater','shorts','trousers','pants','top','skirt','hoodie'].includes(t)) {
          typeHit = true;
        }
      }
    }
    return typeHit || overlap >= 2;
  };
  const computeRecommendationSimilarities = (recs, wardrobe) => {
    const map = {};
    recs.forEach((rec, idx) => {
      const recTags = recToTagSet(rec);
      const matches = [];
      wardrobe.forEach((item) => {
        const itemTags = wardrobeItemToTagSet(item);
        if (hasSimilarity(recTags, itemTags)) {
          matches.push(item);
        }
      });
      map[idx] = matches.slice(0, 3);
    });
    return map;
  };

  const matchesForAnalyzedItem = (it) => {
    const simTags = wardrobeItemToTagSet({ name: it?.name, tags: it?.tags || [] });
    const matches = [];
    wardrobeItems.forEach(w => {
      const wTags = wardrobeItemToTagSet(w);
      if (hasSimilarity(simTags, wTags)) {
        matches.push(w);
      }
    });
    return matches.slice(0, 3);
  };

  const handleRecommendation = async () => {
    setFormError('');
    setMarketError('');
    if (selectedFiles.length > 0 && (!imageAnalysis || imageAnalysis.length === 0)) {
      try {
        const tempForm = new FormData();
        selectedFiles.forEach((file) => tempForm.append('images', file));
        const anRes = await fetch('/api/analyze-temp', { method: 'POST', body: tempForm });
        if (anRes.ok) {
          const anData = await anRes.json();
          if (Array.isArray(anData.items)) {
            setImageAnalysis(anData.items);
          }
        }
      } catch {}
    }
    if (!imageAnalysis || imageAnalysis.length === 0) {
      setFormError('Upload an image first.');
      return;
    }
    if (selectedAnalysisIndex === null || !imageAnalysis[selectedAnalysisIndex]) {
      setFormError('Select the item from the image you want to shop for.');
      return;
    }
    const picked = imageAnalysis[selectedAnalysisIndex];
    setRecommendationLoading(true);
    setRecommendations(null);
    setRecommendationReasoning('');
    setMarketItems([]);
    setFormError('');
    try {
      // Build Rakuten API keyword from analyzed item
      const parts = [picked.name, ...(picked.tags || [])].filter(Boolean);
      const keyword = encodeURIComponent(parts.join(' '));
      const appId = '1047100576843822207';
      const url = `https://app.rakuten.co.jp/services/api/IchibaItem/Search/20170706?format=json&keyword=${keyword}&applicationId=${appId}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Rakuten API error (${res.status})`);
      const data = await res.json();
      const items = Array.isArray(data?.Items) ? data.Items : [];
      const mapped = items.map((entry) => {
        const it = entry?.Item || {};
        const img = Array.isArray(it.mediumImageUrls) && it.mediumImageUrls.length > 0
          ? it.mediumImageUrls[0].imageUrl
          : (Array.isArray(it.smallImageUrls) && it.smallImageUrls.length > 0 ? it.smallImageUrls[0].imageUrl : '');
        return {
          title: it.itemName || '',
          imageUrl: img || '',
          itemUrl: it.itemUrl || '',
          price: it.itemPrice || null,
          shopName: it.shopName || '',
        };
      });
      setMarketItems(mapped);
      // Scroll to results
      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    } catch {
      setMarketError('Failed to fetch items from Rakuten');
    } finally {
      setRecommendationLoading(false);
    }
  };

  const preflightAnalyze = async () => {
    setPreflightSimilar([]);
    setImageAnalysis([]);
    setSelectedAnalysisIndex(null);
    setAnalyzing(true);
    if (selectedFiles.length === 0) { setAnalyzing(false); return; }
    try {
      const tempForm = new FormData();
      selectedFiles.forEach((file) => tempForm.append('images', file));
      const anRes = await fetch('/api/analyze-temp', { method: 'POST', body: tempForm });
      if (anRes.ok) {
        const anData = await anRes.json();
        const analyzedItems = Array.isArray(anData.items) ? anData.items : [];
        setImageAnalysis(analyzedItems);
        const simulated = analyzedItems.map((it) => ({ name: it.name, tags: it.tags || [] }));
        const matches = [];
        simulated.forEach(sim => {
          const simTags = wardrobeItemToTagSet(sim);
          wardrobeItems.forEach(w => {
            const wTags = wardrobeItemToTagSet(w);
            if (hasSimilarity(simTags, wTags)) {
              matches.push(w);
            }
          });
        });
        const seen = new Set();
        const unique = [];
        matches.forEach(m => {
          const key = `${m.imageFilename || ''}-${m.name || ''}`;
          if (!seen.has(key)) { seen.add(key); unique.push(m); }
        });
        setPreflightSimilar(unique.slice(0, 5));
      }
    } catch {
      // ignore
    } finally {
      setAnalyzing(false);
    }
  };

  React.useEffect(() => {
    if (selectedFiles.length > 0) {
      void preflightAnalyze();
    } else {
      setPreflightSimilar([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFiles]);

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="border-b border-gray-200 bg-white sticky top-0 z-10">
        <div className="container mx-auto px-4 py-4">
          <h1 className="text-2xl font-bold text-gray-900">Shop & Discover</h1>
          <p className="text-sm text-gray-500 mt-1">Find items and avoid duplicates</p>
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
      <main className="flex-1 overflow-y-auto pb-32">
        <div className="container mx-auto px-4 py-6 max-w-4xl">
          <div className="mb-6 bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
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
              <div className="text-gray-900 font-medium mb-2">Upload shopping reference image</div>
              <p className="text-gray-500 text-sm mb-4">Drag & drop or choose images</p>
              <input
                type="file"
                accept="image/*"
                multiple
                ref={fileInputRef}
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center rounded-md bg-gray-900 text-white px-4 py-2 text-sm hover:bg-gray-800"
              >
                Choose images
              </button>
            </div>
            {formError && <div className="mt-3 text-sm text-red-600">{formError}</div>}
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
                  {selectedFiles.map((file, index) => (
                    <div key={`${file.name}-${index}`} className="flex-shrink-0 w-28">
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
                    onClick={handleRecommendation}
                    disabled={recommendationLoading || (imageAnalysis.length === 0) || (selectedAnalysisIndex === null)}
                    className="inline-flex items-center justify-center rounded-md bg-gray-900 text-white px-4 py-2 text-sm hover:bg-gray-800 disabled:bg-gray-300"
                  >
                    {recommendationLoading ? 'Finding...' : 'Find similar items'}
                  </button>
                </div>
              </div>
            )}
            {imageAnalysis.length > 0 && (
              <div className="mt-4">
                <div className="text-sm text-gray-900 font-medium mb-2">Select the item you want to shop for</div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {imageAnalysis.map((it, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedAnalysisIndex(idx)}
                      className={`text-left border rounded-lg p-3 transition-shadow ${selectedAnalysisIndex === idx ? 'border-gray-900 shadow' : 'border-gray-200 hover:shadow-sm'}`}
                    >
                      <div className="text-xs text-gray-900 font-medium truncate">{it.name || 'Detected item'}</div>
                      {it.tags && it.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {it.tags.slice(0, 5).map((t, ti) => (
                            <span key={ti} className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-700 rounded">
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {matchesForAnalyzedItem(it).length > 0 && (
                        <div className="mt-2">
                          <div className="text-[11px] text-gray-900 mb-1">Similar in wardrobe</div>
                          <div className="flex gap-1">
                            {matchesForAnalyzedItem(it).map((m, mi) => (
                              <div key={mi} className="w-8 h-8 rounded overflow-hidden border border-gray-200 bg-gray-100 flex-shrink-0">
                                <img
                                  src={m.imageUrl}
                                  alt={m.name || 'Wardrobe item'}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {(analyzing || recommendationLoading) && (
            <div className="mb-6 bg-white border border-gray-200 rounded-lg p-8 shadow-sm">
              <div className="flex flex-col items-center justify-center space-y-4">
                <LoadingSpinner size="lg" className="text-gray-600" />
                <p className="text-gray-600 font-medium text-sm">
                  {analyzing ? 'Analyzing your image...' : 'Finding similar items for you...'}
                </p>
              </div>
            </div>
          )}

          <div ref={resultsRef} className="space-y-4">
            {marketItems && marketItems.length > 0 && (
              <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
                <h3 className="text-lg font-semibold text-gray-900 mb-2">Results</h3>
                {marketError && <div className="text-sm text-red-600 mb-2">{marketError}</div>}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {marketItems.map((it, idx) => (
                    <a
                      key={idx}
                      href={it.itemUrl || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="border border-gray-200 rounded-lg overflow-hidden hover:shadow-md transition-shadow block"
                    >
                      <div className="aspect-square bg-gray-100">
                        {it.imageUrl ? (
                          <img
                            src={it.imageUrl}
                            alt={it.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-gray-400">
                            <svg className="w-12 h-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <div className="text-sm text-gray-900 font-medium line-clamp-2">{it.title}</div>
                        {it.price != null && (
                          <div className="text-xs text-gray-700 mt-1">¥{it.price}</div>
                        )}
                        {it.shopName && (
                          <div className="text-[11px] text-gray-500 mt-0.5">{it.shopName}</div>
                        )}
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
            {recommendations && recommendations.length > 0 && (
              <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
                <h3 className="text-lg font-semibold text-gray-900 mb-2">Recommendations</h3>
                {recommendationReasoning && (
                  <p className="text-sm text-gray-600 mb-4">{recommendationReasoning}</p>
                )}
                {Object.values(recSimilarMap || {}).some(v => Array.isArray(v) && v.length > 0) && (
                  <p className="text-xs text-gray-700 mb-3">
                    Some recommendations are similar to items already in your wardrobe.
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {recommendations.map((rec, idx) => (
                    <div key={idx} className="border border-gray-200 rounded-lg overflow-hidden hover:shadow-md transition-shadow">
                      <div className="aspect-square bg-gray-100 flex items-center justify-center">
                        <img 
                          src={rec.imagePath} 
                          alt={rec.title}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.style.display = 'none';
                            e.target.nextSibling.style.display = 'flex';
                          }}
                        />
                        <div className="hidden w-full h-full items-center justify-center text-gray-400">
                          <svg className="w-12 h-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                          </svg>
                        </div>
                      </div>
                      <div className="p-4">
                        <h4 className="font-medium text-gray-900 text-sm mb-1 line-clamp-2">{rec.title}</h4>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {rec.type && (
                            <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded">{rec.type}</span>
                          )}
                          {rec.color && (
                            <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded">{rec.color}</span>
                          )}
                          {rec.usage && (
                            <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded">{rec.usage}</span>
                          )}
                        </div>
                        {recSimilarMap[idx] && recSimilarMap[idx].length > 0 && (
                          <div className="mt-3">
                            <div className="text-xs text-gray-900 mb-2">Already in your wardrobe</div>
                            <div className="grid grid-cols-3 gap-2">
                              {recSimilarMap[idx].map((m, i) => (
                                <div key={i} className="border border-gray-200 rounded-lg overflow-hidden">
                                  <div className="aspect-square bg-gray-100">
                                    <img
                                      src={m.imageUrl}
                                      alt={m.name || 'Wardrobe item'}
                                      className="w-full h-full object-cover"
                                    />
                                  </div>
                                  <div className="p-1.5">
                                    <div className="text-[10px] text-gray-900 truncate">{m.name || 'Item'}</div>
                                    {m.tags && Array.isArray(m.tags) && m.tags.length > 0 && (
                                      <div className="flex flex-wrap gap-1 mt-1">
                                        {m.tags.slice(0, 3).map((t, ti) => (
                                          <span key={ti} className="text-[9px] px-1 py-0.5 bg-gray-100 text-gray-700 rounded">
                                            {t}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

window.ShopPage = ShopPage;


