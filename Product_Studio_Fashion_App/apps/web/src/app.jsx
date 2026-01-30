function FileUploadForm() {
  const [selectedFiles, setSelectedFiles] = React.useState([]);
  const [preferenceDescription, setPreferenceDescription] = React.useState('');
  const [userPreferences, setUserPreferences] = React.useState({});
  const [userNotes, setUserNotes] = React.useState([]);
  const [loading, setLoading] = React.useState(false);
  const [isDragging, setIsDragging] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [recommendations, setRecommendations] = React.useState(null);
  const [recommendationQuestions, setRecommendationQuestions] = React.useState(null);
  const [recommendationReasoning, setRecommendationReasoning] = React.useState('');
  const [recommendationLoading, setRecommendationLoading] = React.useState(false);
  const fileInputRef = React.useRef(null);
  const resultsRef = React.useRef(null);
  const [wardrobeItems, setWardrobeItems] = React.useState([]);
  const [recSimilarMap, setRecSimilarMap] = React.useState({});
  const [preflightSimilar, setPreflightSimilar] = React.useState([]);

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
        console.error('Failed to load profile', error);
      }
    };
    fetchProfile();
    // Load wardrobe items
    const fetchWardrobe = async () => {
      try {
        const r = await fetch('/api/wardrobe');
        if (r.ok) {
          const d = await r.json();
          setWardrobeItems(Array.isArray(d.items) ? d.items : []);
        }
      } catch (e) {
        // ignore
      }
    };
    fetchWardrobe();
  }, []);

  const handleFileChange = (event) => {
    setSelectedFiles(Array.from(event.target.files));
    setFormError('');
  };

  const handlePreferenceDescriptionChange = (event) => {
    setPreferenceDescription(event.target.value);
    if (formError) {
      setFormError('');
    }
  };

  const handleButtonClick = () => {
    fileInputRef.current.click();
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files).filter(file => file.type.startsWith('image/'));
    if (files.length > 0) {
      setSelectedFiles(files);
    }
    setFormError('');
  };

  // ----- Similarity helpers -----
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
    // Strong match if type overlaps
    // Otherwise match if at least 2 overlapping tags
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

  // Check if input is a recommendation request
  const isRecommendationRequest = (text) => {
    const lowerText = text.toLowerCase();
    const recommendationKeywords = [
      'recommend', 'suggest', 'find', 'show me', 'what should', 'help me find',
      'looking for', 'need', 'want', 'give me', 'can you suggest'
    ];
    return recommendationKeywords.some(keyword => lowerText.includes(keyword));
  };

  const handleRecommendation = async (query) => {
    setRecommendationLoading(true);
    setFormError('');
    setRecommendations(null);
    setRecommendationQuestions(null);
    setRecommendationReasoning('');

    try {
      const res = await fetch('/api/recommend', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
      });

      const data = await res.json();
      if (res.ok) {
        if (data.hasEnoughInfo && data.recommendations) {
          setRecommendations(data.recommendations);
          setRecommendationReasoning(data.reasoning || '');
          // Compute wardrobe similarities for recs
          try {
            const map = computeRecommendationSimilarities(data.recommendations, wardrobeItems);
            setRecSimilarMap(map);
          } catch {
            setRecSimilarMap({});
          }
        } else if (data.questions) {
          setRecommendationQuestions(data.questions);
          setRecommendationReasoning(data.reasoning || '');
        }
        // Scroll to results
        setTimeout(() => {
          resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
      } else {
        setFormError(data.error || 'An error occurred');
      }
    } catch (error) {
      console.error('Error getting recommendation:', error);
      setFormError('Failed to connect to server');
    } finally {
      setRecommendationLoading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');

    if (selectedFiles.length === 0 && !preferenceDescription.trim()) {
      setFormError('Add at least a description or an image.');
      return;
    }

    const query = preferenceDescription.trim();
    
    // Check if this is a recommendation request
    if (isRecommendationRequest(query) && selectedFiles.length === 0) {
      await handleRecommendation(query);
      setPreferenceDescription('');
      return;
    }

    // Otherwise, treat as preference update
    setLoading(true);

    // Preflight analyze uploaded images and compute similarity with wardrobe
    try {
      if (selectedFiles.length > 0) {
        const tempForm = new FormData();
        selectedFiles.forEach((file) => tempForm.append('images', file));
        const anRes = await fetch('/api/analyze-temp', { method: 'POST', body: tempForm });
        if (anRes.ok) {
          const anData = await anRes.json();
          const analyzedItems = Array.isArray(anData.items) ? anData.items : [];
          // Convert analyzed to wardrobe-like items for comparison
          const simulated = analyzedItems.map((it) => ({ name: it.name, tags: it.tags || [] }));
          // For UX, compute similarities of each analyzed item vs wardrobe, flatten and de-dup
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
          // Deduplicate by image filename/name
          const seen = new Set();
          const unique = [];
          matches.forEach(m => {
            const key = `${m.imageFilename || ''}-${m.name || ''}`;
            if (!seen.has(key)) {
              seen.add(key);
              unique.push(m);
            }
          });
          setPreflightSimilar(unique.slice(0, 5));
        } else {
          setPreflightSimilar([]);
        }
      } else {
        setPreflightSimilar([]);
      }
    } catch {
      setPreflightSimilar([]);
    }

    const formData = new FormData();
    selectedFiles.forEach((file) => {
      formData.append('images', file);
    });
    formData.append('preferenceDescription', preferenceDescription || '');

    try {
      const res = await fetch('/api/prompt', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (res.ok) {
        setUserPreferences(data.preferences || {});
        setUserNotes(data.notes || []);
        setPreferenceDescription('');
        setSelectedFiles([]);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
        // Scroll to results
        setTimeout(() => {
          resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
      } else {
        setFormError(data.error || 'An error occurred');
      }
    } catch (error) {
      console.error('Error uploading file:', error);
      setFormError('Failed to connect to server');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Header */}
      <header className="border-b border-gray-200 bg-white sticky top-0 z-10">
        <div className="container mx-auto px-4 py-4">
          <h1 className="text-2xl font-bold text-gray-900">Style Analyzer</h1>
          <p className="text-sm text-gray-500 mt-1">AI-powered clothing preference analysis</p>
        </div>
      </header>

      {/* Main Content Area - Scrollable */}
      <main className="flex-1 overflow-y-auto pb-32">
        <div className="container mx-auto px-4 py-6 max-w-4xl">
          {/* User Understanding Section */}
          {(Object.keys(userPreferences).length > 0 || userNotes.length > 0 || recommendations || recommendationQuestions) && !loading && !recommendationLoading && (
            <div ref={resultsRef} className="mb-6 space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              {/* Recommendations */}
              {recommendations && recommendations.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
                  <h3 className="text-lg font-semibold text-gray-900 mb-2">Recommendations</h3>
                  {recommendationReasoning && (
                    <p className="text-sm text-gray-600 mb-4">{recommendationReasoning}</p>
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
                            <div className="mt-2 text-xs text-green-700">
                              You own something similar: {recSimilarMap[idx].map(m => m.name || 'Item').slice(0,2).join(', ')}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recommendation Questions */}
              {recommendationQuestions && recommendationQuestions.length > 0 && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-6 shadow-sm">
                  <h3 className="text-lg font-semibold text-gray-900 mb-2">I need a bit more information</h3>
                  {recommendationReasoning && (
                    <p className="text-sm text-gray-700 mb-4">{recommendationReasoning}</p>
                  )}
                  <div className="space-y-3">
                    {recommendationQuestions.map((question, idx) => (
                      <div key={idx} className="bg-white rounded-lg p-4 border border-blue-100">
                        <p className="text-sm text-gray-900 font-medium">{question}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-gray-600 mt-4">Please answer these questions in your next message to get personalized recommendations.</p>
                </div>
              )}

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
                              {value.map((item, idx) => (
                                <span key={idx} className="inline-block px-2.5 py-1 bg-white border border-gray-200 rounded-md text-xs">
                                  {item}
                                </span>
                              ))}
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

          {/* Loading State */}
          {(loading || recommendationLoading) && (
            <div className="mb-6 bg-white border border-gray-200 rounded-lg p-8 shadow-sm">
              <div className="flex flex-col items-center justify-center space-y-4">
                <LoadingSpinner size="lg" className="text-gray-600" />
                <p className="text-gray-600 font-medium text-sm">
                  {recommendationLoading ? 'Finding the perfect recommendations for you...' : 'Analyzing your style preferences...'}
                </p>
              </div>
            </div>
          )}

          {/* Empty State */}
          {!loading && Object.keys(userPreferences).length === 0 && userNotes.length === 0 && (
            <div className="text-center py-12">
              <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg className="w-8 h-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Get Started</h3>
              <p className="text-sm text-gray-500 max-w-sm mx-auto">
                Upload images and describe your preferences below to receive an AI-powered style analysis
              </p>
            </div>
          )}
        </div>
      </main>

      {/* Fixed Chat Input at Bottom */}
      <div className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] z-20">
        <form onSubmit={handleSubmit} className="container mx-auto px-4 py-5 md:py-6 max-w-3xl">
          {/* File Preview */}
          {selectedFiles.length > 0 && (
            <div className="mb-4 flex items-center gap-3 overflow-x-auto pb-2">
              {selectedFiles.map((file, index) => (
                <div key={index} className="flex-shrink-0 flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2 border border-gray-200">
                  <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <span className="text-xs text-gray-700 font-medium truncate max-w-[120px]">{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedFiles(selectedFiles.filter((_, i) => i !== index))}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {formError && (
            <div className="mb-3 text-sm text-red-600">
              {formError}
            </div>
          )}

          {/* Input Area */}
          <div className="flex items-center gap-4 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 md:px-5 md:py-4 shadow-sm">
            {/* File Upload Button */}
            <button
              type="button"
              onClick={handleButtonClick}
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

            {/* Text Input */}
            <div className="flex-1 relative">
              <textarea
                value={preferenceDescription}
                onChange={(e) => {
                  handlePreferenceDescriptionChange(e);
                  const target = e.target;
                  target.style.height = 'auto';
                  target.style.height = Math.min(target.scrollHeight, 140) + 'px';
                }}
                placeholder="Describe your preferences or ask for recommendations (e.g., 'Recommend casual shirts for men')..."
                rows={2}
                className="w-full px-4 py-3 pr-12 bg-white border border-gray-300 rounded-2xl focus:ring-2 focus:ring-gray-900 focus:border-gray-900 text-gray-900 placeholder:text-gray-400 resize-none transition-all duration-200 text-base"
                style={{
                  minHeight: '72px',
                  maxHeight: '160px',
                }}
              />
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={(loading || recommendationLoading) || (selectedFiles.length === 0 && !preferenceDescription.trim())}
              className="flex-shrink-0 w-11 h-11 md:w-12 md:h-12 rounded-xl bg-gray-900 hover:bg-gray-800 disabled:bg-gray-300 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors"
            >
              {loading ? (
                <LoadingSpinner size="sm" className="text-white" />
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                </svg>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

window.FileUploadForm = FileUploadForm;
