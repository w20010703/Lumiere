function PreferencePage() {
  const [selectedFiles, setSelectedFiles] = React.useState([]);
  const [preferenceDescription, setPreferenceDescription] = React.useState('');
  const [userPreferences, setUserPreferences] = React.useState({});
  const [userNotes, setUserNotes] = React.useState([]);
  const [loading, setLoading] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const fileInputRef = React.useRef(null);
  const resultsRef = React.useRef(null);
  const [catalogItems, setCatalogItems] = React.useState([]);
  const [catalogLoading, setCatalogLoading] = React.useState(false);
  const currentView = 'preferences';
  const [selectedFilters, setSelectedFilters] = React.useState([]); // Array<{ key, value }>

  const fetchCatalog = React.useCallback(async (filters) => {
    try {
      setCatalogLoading(true);
      // Only fetch when there are selected filters
      if (!Array.isArray(filters) || filters.length === 0) {
        setCatalogItems([]);
        return;
      }
      // Build Rakuten keyword strictly from selected tags
      const parts = filters.map((f) => f?.value).filter(Boolean);
      const keyword = encodeURIComponent(parts.join(' '));
      const appId = '1047100576843822207';
      const url = `https://app.rakuten.co.jp/services/api/IchibaItem/Search/20170706?format=json&keyword=${keyword}&applicationId=${appId}`;
      const res = await fetch(url);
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
      setCatalogItems(mapped);
    } catch {
      setCatalogItems([]);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const fetchProfile = async () => {
      try {
        const res = await fetch('/api/profile');
        if (res.ok) {
          const data = await res.json();
          setUserPreferences(data.preferences || {});
          setUserNotes(data.notes || []);
        }
      } catch (error) {
        // ignore
      }
    };
    fetchProfile();
  }, [fetchCatalog]);

  React.useEffect(() => {
    // Fetch only when selected tags change
    void fetchCatalog(selectedFilters);
  }, [selectedFilters, fetchCatalog]);

  const handleFileChange = (event) => {
    setSelectedFiles(Array.from(event.target.files));
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (selectedFiles.length === 0 && !preferenceDescription.trim()) {
      setFormError('Add at least a description or an image.');
      return;
    }
    setLoading(true);
    const prevPrefs = userPreferences || {};
    const formData = new FormData();
    selectedFiles.forEach((file) => {
      formData.append('images', file);
    });
    formData.append('preferenceDescription', preferenceDescription || '');
    // Strict update: only update existing preference keys, do not add new ones
    formData.append('strictUpdate', 'true');
    try {
      const res = await fetch('/api/prompt', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        setUserPreferences(data.preferences || {});
        setUserNotes(data.notes || []);
        // Select newly added tags by default and refresh catalog with them
        try {
          const nextSelected = [];
          const arrayKeys = ['colors','styles','brands','materials','occasion','patterns','fit'];
          arrayKeys.forEach((k) => {
            const after = Array.isArray(data?.preferences?.[k]) ? data.preferences[k] : [];
            const before = Array.isArray(prevPrefs?.[k]) ? prevPrefs[k] : [];
            after.forEach((val) => {
              if (!before.includes(val)) {
                nextSelected.push({ key: k, value: val });
              }
            });
          });
          // Union newly added tags with existing selected filters (no duplicates)
          const effective = [...selectedFilters];
          nextSelected.forEach((t) => {
            if (!effective.some((f) => f.key === t.key && f.value === t.value)) {
              effective.push(t);
            }
          });
          setSelectedFilters(effective);
          await fetchCatalog(effective);
        } catch {
          // ignore and fall back
          await fetchCatalog(selectedFilters);
        }
        setPreferenceDescription('');
        setSelectedFiles([]);
        if (fileInputRef.current) fileInputRef.current.value = '';
        setTimeout(() => {
          resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
      } else {
        setFormError(data.error || 'An error occurred');
      }
    } catch (_e) {
      setFormError('Failed to connect to server');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="border-b border-gray-200 bg-white sticky top-0 z-10">
        <div className="container mx-auto px-4 py-4">
          <h1 className="text-2xl font-bold text-gray-900">Preferences</h1>
          <p className="text-sm text-gray-500 mt-1">Update and analyze your style</p>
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
          {(Object.keys(userPreferences).length > 0 || userNotes.length > 0) && !loading && (
            <div ref={resultsRef} className="mb-6 space-y-4">
              {userNotes.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
                  <h3 className="text-sm font-semibold text-gray-900 mb-4">Semantic Notes</h3>
                  <ul className="space-y-2">
                    {userNotes.map((note, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm text-gray-700">
                        <span className="mt-1 h-1.5 w-1.5 rounded-full bg-gray-900 inline-block"></span>
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {Object.keys(userPreferences).length > 0 && (
                <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
                  <h3 className="text-sm font-semibold text-gray-900 mb-4">Your Preferences</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {Object.entries(userPreferences).map(([key, value]) => (
                      <div key={key} className="border border-gray-100 rounded-lg p-4 bg-gray-50">
                        <div className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">
                          {key.replace(/_/g, ' ')}
                        </div>
                        <div className="text-sm text-gray-900">
                          {Array.isArray(value) ? (
                            <div className="flex flex-wrap gap-1.5">
                              {value.map((item, idx) => {
                                const isSelected = Array.isArray(selectedFilters) && selectedFilters.some((f) => f.key === key && f.value === item);
                                return (
                                  <div key={idx} className={`flex items-center gap-1 px-2.5 py-1 border rounded-md text-xs ${isSelected ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-900 border-gray-200'}`}>
                                    <button
                                      type="button"
                                      className="font-medium"
                                      onClick={async () => {
                                        let nextFilters = [];
                                        if (isSelected) {
                                          nextFilters = selectedFilters.filter((f) => !(f.key === key && f.value === item));
                                        } else {
                                          nextFilters = [...selectedFilters, { key, value: item }];
                                        }
                                        setSelectedFilters(nextFilters);
                                        await fetchCatalog(nextFilters);
                                      }}
                                    >
                                      {item}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Remove"
                                      className={`ml-1 p-0.5 rounded ${isSelected ? 'hover:bg-white/20' : 'hover:bg-gray-100'}`}
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        try {
                                          const params = new URLSearchParams({ key, value: item });
                                          const res = await fetch(`/api/preferences/tag?${params.toString()}`, {
                                            method: 'DELETE',
                                          });
                                          const data = await res.json();
                                          if (res.ok) {
                                            // Update local preferences state
                                            setUserPreferences((prev) => {
                                              const next = { ...prev };
                                              if (Array.isArray(next[key])) {
                                                next[key] = next[key].filter((v) => v !== item);
                                              }
                                              return next;
                                            });
                                            // If the removed tag(s) were selected, clear them
                                            const nextAfterDelete = selectedFilters.filter((f) => !(f.key === key && f.value === item));
                                            setSelectedFilters(nextAfterDelete);
                                            await fetchCatalog(nextAfterDelete);
                                          }
                                        } catch {
                                          // ignore
                                        }
                                      }}
                                    >
                                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                      </svg>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="font-medium">{value}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {loading && (
            <div className="mb-6 bg-white border border-gray-200 rounded-lg p-8 shadow-sm">
              <div className="flex flex-col items-center justify-center space-y-4">
                <LoadingSpinner size="lg" className="text-gray-600" />
                <p className="text-gray-600 font-medium text-sm">Analyzing your style...</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {formError && <div className="text-sm text-red-600">{formError}</div>}
            <div className="bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 md:px-5 md:py-4 shadow-sm">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-shrink-0 w-11 h-11 md:w-12 md:h-12 rounded-xl bg-gray-100 hover:bg-gray-200 border border-gray-200 flex items-center justify-center transition-colors"
                >
                  <svg className="w-5 h-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                </button>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  className="sr-only"
                />
                <div className="flex-1">
                  <textarea
                    value={preferenceDescription}
                    onChange={(e) => setPreferenceDescription(e.target.value)}
                    placeholder="Describe your preferences or constraints (colors, styles, occasions, etc.)"
                    rows={2}
                    className="w-full px-4 py-3 pr-12 bg-white border border-gray-300 rounded-2xl focus:ring-2 focus:ring-gray-900 focus:border-gray-900 text-gray-900 placeholder:text-gray-400 resize-none transition-all duration-200 text-base"
                    style={{ minHeight: '72px', maxHeight: '160px' }}
                  />
                </div>
                <button
                  type="submit"
                  className="flex-shrink-0 w-11 h-11 md:w-12 md:h-12 rounded-xl bg-gray-900 hover:bg-gray-800 text-white flex items-center justify-center transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                  </svg>
                </button>
              </div>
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
                </div>
              )}
            </div>
          </form>

          {/* Catalog shopping block */}
          <div className="mt-6 bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Results</h3>
                <p className="text-sm text-gray-500">Powered by Rakuten</p>
              </div>
            </div>
            {catalogLoading ? (
              <div className="py-8 flex justify-center">
                <LoadingSpinner size="lg" className="text-gray-600" />
              </div>
            ) : catalogItems.length === 0 ? (
              <div className="text-sm text-gray-500">No items found. Adjust your preference tags to refine results.</div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {catalogItems.map((item, idx) => (
                  <a
                    key={idx}
                    href={item.itemUrl || '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="border border-gray-200 rounded-lg overflow-hidden hover:shadow-md transition-shadow block"
                  >
                    <div className="aspect-square bg-gray-100">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.title}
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
                      <div className="text-sm text-gray-900 font-medium line-clamp-2">{item.title}</div>
                      {item.price != null && (
                        <div className="text-xs text-gray-700 mt-1">¥{item.price}</div>
                      )}
                      {item.shopName && (
                        <div className="text-[11px] text-gray-500 mt-0.5">{item.shopName}</div>
                      )}
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

window.PreferencePage = PreferencePage;


