/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { GoogleGenAI, Type } from '@google/genai';
import { refreshUsage, startUsageMeter } from './usage';

interface FlashcardSource {
  url: string;
  title: string;
}

interface Flashcard {
  term: string;
  definition: string;
  sources: FlashcardSource[];
}

interface GenerationResponse {
  overview: string;
  overviewSources: FlashcardSource[];
  flashcards: Flashcard[];
}

// Global UI References
const topicInput = document.getElementById('topicInput') as HTMLInputElement;
const generateButton = document.getElementById('generateButton') as HTMLButtonElement;
const flashcardsContainer = document.getElementById('flashcardsContainer') as HTMLDivElement;
const errorMessage = document.getElementById('errorMessage') as HTMLDivElement;
const difficultyButtons = document.querySelectorAll('#difficultySelector .pill-btn');
const quantitySelector = document.getElementById('quantitySelector') as HTMLSelectElement;
const loadingCircle = document.getElementById('loadingCircle') as unknown as SVGCircleElement;
const progressContainer = document.getElementById('progressContainer') as HTMLDivElement;
const ringLabel = document.getElementById('ringLabel') as HTMLDivElement;
const cardCountLabel = document.getElementById('cardCountLabel') as HTMLSpanElement;
const themeToggle = document.getElementById('themeToggle') as HTMLButtonElement;
const moreInfoButton = document.getElementById('moreInfoButton') as HTMLButtonElement;
const tenMoreButton = document.getElementById('tenMoreButton') as HTMLButtonElement;
const regenerateCardsButton = document.getElementById('regenerateCardsButton') as HTMLButtonElement;
const clearSubjectButton = document.getElementById('clearSubjectButton') as HTMLButtonElement;

const overviewSection = document.getElementById('overviewSection') as HTMLElement;
const overviewToggle = document.getElementById('overviewToggle') as HTMLElement;
const overviewTitle = document.getElementById('overviewTitle') as HTMLElement;
const overviewText = document.getElementById('overviewText') as HTMLDivElement;
const overviewSources = document.getElementById('overviewSources') as HTMLDivElement;

const resultsSection = document.getElementById('resultsSection') as HTMLElement;
const resultsToggle = document.getElementById('resultsToggle') as HTMLElement;

// App State
let selectedDifficulty = 'medium';
let deckDifficulty = 'medium';
let selectedModel = 'gemini-3.5-flash-lite';
let viewedCards = new Set<number>();
let currentDeck: GenerationResponse | null = null;
let currentTopic = "";
let loadingInterval: number | null = null;
let usedTerms = new Set<string>();
let activeDeckId: string | null = null;
let aiBusy = false;

interface SavedDeck {
  id: string; name: string; topic: string; difficulty: string;
  deck: GenerationResponse; viewed: number[]; updatedAt: string;
}
const libraryKey = 'study_deck_library_v1';
const libraryList = document.getElementById('libraryList')!;
const librarySearch = document.getElementById('librarySearch') as HTMLInputElement;
const libraryStatus = document.getElementById('libraryStatus')!;
const saveDeckButton = document.getElementById('saveDeckButton') as HTMLButtonElement;

function readLibrary(): SavedDeck[] {
  const entries = JSON.parse(localStorage.getItem(libraryKey) || '[]');
  if (!Array.isArray(entries)) throw new Error('Saved library is not readable.');
  return entries.filter(e => e && typeof e.id === 'string' && typeof e.name === 'string' &&
    typeof e.topic === 'string' && e.deck && Array.isArray(e.deck.flashcards) && Array.isArray(e.viewed));
}

function writeLibrary(entries: SavedDeck[]) {
  localStorage.setItem(libraryKey, JSON.stringify(entries));
  renderLibrary();
}

function persistActiveDeck() {
  if (!currentDeck) return;
  const entries = readLibrary();
  const previous = entries.find(e => e.id === activeDeckId);
  const entry: SavedDeck = {
    id: previous?.id || crypto.randomUUID(), name: previous?.name || currentTopic,
    topic: currentTopic, difficulty: deckDifficulty, deck: structuredClone(currentDeck),
    viewed: Array.from(viewedCards), updatedAt: new Date().toISOString()
  };
  // Write first: a full browser storage must not falsely report a successful save.
  localStorage.setItem(libraryKey, JSON.stringify([entry, ...entries.filter(e => e.id !== entry.id)]));
  activeDeckId = entry.id;
  libraryStatus.textContent = `Saved “${entry.name}” in this browser. Clear Subject keeps your library.`;
  renderLibrary();
}

function openSavedDeck(entry: SavedDeck) {
  if (aiBusy) return;
  currentDeck = structuredClone(entry.deck);
  currentTopic = entry.topic;
  activeDeckId = entry.id;
  selectedDifficulty = entry.difficulty || 'medium';
  deckDifficulty = selectedDifficulty;
  viewedCards = new Set(entry.viewed.filter(i => i >= 0 && i < currentDeck!.flashcards.length));
  usedTerms = new Set(currentDeck.flashcards.map(card => card.term.toLowerCase()));
  topicInput.value = currentTopic;
  difficultyButtons.forEach(btn => btn.classList.toggle('active', (btn as HTMLButtonElement).dataset.level === selectedDifficulty));
  renderDeck(currentDeck, currentTopic);
  overviewSection.classList.remove('is-collapsed');
  resultsSection.classList.remove('is-collapsed');
  regenerateCardsButton.classList.remove('hidden');
  tenMoreButton.classList.remove('hidden');
  saveSession(currentTopic);
  libraryStatus.textContent = `Opened “${entry.name}”. No AI request used.`;
}

function renderLibrary() {
  saveDeckButton.disabled = !currentDeck || aiBusy;
  libraryList.replaceChildren();
  try {
    const entries = readLibrary();
    document.getElementById('libraryCount')!.textContent = `${entries.length}`;
    const query = librarySearch.value.trim().toLowerCase();
    const matches = entries.filter(e => `${e.name} ${e.topic}`.toLowerCase().includes(query));
    if (!matches.length) {
      const empty = document.createElement('p'); empty.className = 'library-empty';
      empty.textContent = entries.length ? 'No saved decks match your search.' : 'Your saved decks will appear here after you generate a deck.';
      libraryList.appendChild(empty);
    }
    for (const entry of matches) {
      const card = document.createElement('article');
      card.className = `saved-deck${activeDeckId === entry.id ? ' is-current' : ''}`;
      const name = document.createElement('h3'); name.textContent = entry.name;
      const details = document.createElement('p');
      details.textContent = `${entry.deck.flashcards.length} cards · ${entry.viewed.length} reviewed · ${entry.difficulty || 'medium'}`;
      const updated = document.createElement('p');
      updated.textContent = `Saved ${new Date(entry.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}${activeDeckId === entry.id ? ' · Current deck' : ''}`;
      const actions = document.createElement('div'); actions.className = 'deck-actions';
      const action = (label: string, run: () => void, danger = false) => {
        const button = document.createElement('button'); button.className = `library-button${danger ? ' danger' : ''}`;
        button.textContent = label; button.disabled = aiBusy;
        button.setAttribute('aria-label', `${label} ${entry.name}`);
        button.addEventListener('click', () => { try { run(); } catch { libraryStatus.textContent = 'Could not update your library. Browser storage may be full or unavailable.'; } });
        actions.appendChild(button);
      };
      action('Open', () => openSavedDeck(entry));
      action('Rename', () => {
        const name = window.prompt('Deck name', entry.name)?.trim().slice(0, 120);
        if (!name) return;
        writeLibrary(readLibrary().map(e => e.id === entry.id ? { ...e, name } : e));
        libraryStatus.textContent = `Renamed deck to “${name}”.`;
      });
      action('Delete', () => {
        if (!window.confirm(`Delete “${entry.name}” from this browser’s library?`)) return;
        writeLibrary(readLibrary().filter(e => e.id !== entry.id));
        if (activeDeckId === entry.id) { activeDeckId = null; currentDeck = null; performDeepClear(); }
        libraryStatus.textContent = `Deleted “${entry.name}” from the library.`;
      }, true);
      card.append(name, details, updated, actions); libraryList.appendChild(card);
    }
  } catch { libraryStatus.textContent = 'Your library could not be read. Enable browser storage to save decks.'; }
}

function setAiBusy(value: boolean) {
  aiBusy = value;
  for (const button of [generateButton, regenerateCardsButton, moreInfoButton, tenMoreButton, clearSubjectButton]) button.disabled = value;
  difficultyButtons.forEach(button => { (button as HTMLButtonElement).disabled = value; });
  quantitySelector.disabled = value;
  renderLibrary();
}

function aiClient() {
  return new GoogleGenAI({ apiKey: 'server-managed', httpOptions: { baseUrl: `${window.location.origin}/api-proxy` } });
}

function showAiError(error: unknown) {
  let message = error instanceof Error ? error.message : 'Generation failed. Please try again.';
  try { message = JSON.parse(message.slice(message.indexOf('{'))).error?.message || message; } catch { /* Plain error message. */ }
  errorMessage.textContent = message;
  errorMessage.style.color = 'var(--accent-orange)';
}

/**
 * Robustly resets the entire application state and UI.
 */
function performDeepClear() {
  console.log("Performing deep clear...");
  
  // 1. Storage Purge
  localStorage.removeItem('study_deck_session');
  localStorage.removeItem('study_deck_viewed');
  localStorage.removeItem('study_deck_used_terms');
  
  // 2. State Reset
  viewedCards.clear();
  usedTerms.clear();
  currentDeck = null;
  currentTopic = "";
  activeDeckId = null;
  if (loadingInterval) {
    clearInterval(loadingInterval);
    loadingInterval = null;
  }
  
  // 3. UI Cleanup
  flashcardsContainer.innerHTML = '';
  overviewText.innerHTML = 'Ready for a subject entry...';
  overviewTitle.textContent = 'Topic Summary';
  overviewSources.innerHTML = '';
  cardCountLabel.textContent = '0';
  topicInput.value = '';
  
  // 4. Status/Feedback Reset
  errorMessage.textContent = 'Ready to learn';
  errorMessage.style.color = 'var(--text-dim)';
  ringLabel.textContent = 'AI';
  
  // Progress Ring Reset
  if (loadingCircle) {
    const radius = 32;
    const circumference = 2 * Math.PI * radius;
    loadingCircle.style.strokeDashoffset = circumference.toString();
  }
  
  // 5. Visibility Reset
  progressContainer.classList.remove('is-loading');
  regenerateCardsButton.classList.add('hidden');
  tenMoreButton.classList.add('hidden');
  overviewSection.classList.add('is-collapsed');
  resultsSection.classList.add('is-collapsed');
  
  // 6. Focus restoration
  generateButton.disabled = false;
  renderLibrary();
  topicInput.focus();
}

function init() {
  // Theme Restoration
  const savedTheme = localStorage.getItem('study_deck_theme') || 'dark-mode';
  document.body.className = savedTheme;
  updateThemeIcon(savedTheme);

  // Session Restoration
  const saved = localStorage.getItem('study_deck_session');
  if (saved) {
    try {
      const data = JSON.parse(saved);
      const savedViewed = localStorage.getItem('study_deck_viewed');
      if (savedViewed) viewedCards = new Set(JSON.parse(savedViewed));
      
      const savedUsedTerms = localStorage.getItem('study_deck_used_terms');
      if (savedUsedTerms) usedTerms = new Set(JSON.parse(savedUsedTerms));
      
      currentDeck = data.deck;
      currentTopic = data.topic;
      activeDeckId = data.deckId || null;
      selectedDifficulty = data.difficulty || 'medium';
      deckDifficulty = selectedDifficulty;
      topicInput.value = currentTopic;
      difficultyButtons.forEach(btn => btn.classList.toggle('active', (btn as HTMLButtonElement).dataset.level === selectedDifficulty));
      renderDeck(data.deck, data.topic);
      regenerateCardsButton.classList.remove('hidden');
      tenMoreButton.classList.remove('hidden');
      
      // Auto-expand on restoration if content exists
      overviewSection.classList.remove('is-collapsed');
      resultsSection.classList.remove('is-collapsed');
      saveSession(currentTopic);
    } catch (e) {
      console.error("Failed to restore session", e);
    }
  }
  renderLibrary();
  startUsageMeter();
}

function updateThemeIcon(theme: string) {
  const icon = themeToggle.querySelector('.material-symbols-rounded');
  if (icon) icon.textContent = theme === 'dark-mode' ? 'light_mode' : 'dark_mode';
}

function saveSession(topic: string) {
  if (currentDeck) {
    try {
      persistActiveDeck();
      localStorage.setItem('study_deck_session', JSON.stringify({ topic, deck: currentDeck, deckId: activeDeckId, difficulty: deckDifficulty }));
      localStorage.setItem('study_deck_viewed', JSON.stringify(Array.from(viewedCards)));
      localStorage.setItem('study_deck_used_terms', JSON.stringify(Array.from(usedTerms)));
    } catch { libraryStatus.textContent = 'This deck could not be saved. Browser storage may be full or unavailable; keep this page open.'; }
  }
}

function updateProgress(percent: number) {
  if (!loadingCircle) return;
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;
  loadingCircle.style.strokeDashoffset = offset.toString();
}

function updateStudyProgress() {
  if (!currentDeck) return;
  const total = currentDeck.flashcards.length;
  const percent = Math.round((viewedCards.size / total) * 100);
  updateProgress(percent);
  ringLabel.textContent = `${percent}%`;
  
  if (viewedCards.size === total) {
    errorMessage.textContent = 'Mastery Achieved! 🎉';
    errorMessage.style.color = 'var(--accent-purple)';
  } else {
    errorMessage.textContent = `${viewedCards.size} / ${total} Reviewed`;
    errorMessage.style.color = 'var(--text-dim)';
  }
}

function startLoadingSimulation() {
  let progress = 0;
  const stages = [
    { threshold: 15, msg: "Connecting..." },
    { threshold: 35, msg: "Preparing..." },
    { threshold: 60, msg: "Reasoning..." },
    { threshold: 85, msg: "Organizing..." },
    { threshold: 99, msg: "Polishing..." }
  ];

  progressContainer.classList.add('is-loading');
  ringLabel.textContent = "0%";
  
  loadingInterval = window.setInterval(() => {
    const increment = progress < 80 ? Math.random() * 2 : Math.random() * 0.3;
    progress = Math.min(99, progress + increment);
    
    updateProgress(progress);
    ringLabel.textContent = `${Math.floor(progress)}%`;
    
    const stage = stages.find(s => progress <= s.threshold) || stages[stages.length - 1];
    errorMessage.textContent = stage.msg;
  }, 150);
}

function stopLoadingSimulation() {
  if (loadingInterval) {
    clearInterval(loadingInterval);
    loadingInterval = null;
  }
  progressContainer.classList.remove('is-loading');
}

// Helper to ensure URLs are absolute and functional
function sanitizeUrl(url: string): string {
  try {
    if (!url) return '#';
    // Check if it starts with http:// or https://
    if (/^https?:\/\//i.test(url)) {
      return url;
    }
    // Assume https if protocol missing
    return `https://${url}`;
  } catch (e) {
    return '#';
  }
}

function createCardElement(card: Flashcard, index: number, topic: string) {
  const cardEl = document.createElement('div');
  cardEl.className = `flashcard ${viewedCards.has(index) ? 'is-viewed' : ''}`;
  
  const sourcesHtml = (card.sources || []).map(s => `
    <a href="${sanitizeUrl(s.url)}" target="_blank" rel="noopener noreferrer" class="source-link" onclick="event.stopPropagation()">
      ${s.title}
    </a>
  `).join('');

  cardEl.innerHTML = `
    <div class="flashcard-inner">
      <div class="flashcard-front">
        <div class="card-top">
          <span class="card-label">CARD ${index + 1}</span>
          <span class="material-symbols-rounded status-check">check_circle</span>
        </div>
        <div class="term"><div>${card.term}</div></div>
      </div>
      <div class="flashcard-back">
        <div class="card-top"><span class="def-label">${card.term}</span></div>
        <div class="definition"><div>${card.definition}</div></div>
        ${sourcesHtml ? `<div class="card-sources"><span class="card-label" style="width: 100%;">Sources</span>${sourcesHtml}</div>` : ''}
      </div>
    </div>
  `;

  cardEl.addEventListener('click', () => {
    cardEl.classList.toggle('flipped');
    if (!viewedCards.has(index)) {
      viewedCards.add(index);
      cardEl.classList.add('is-viewed');
      updateStudyProgress();
      saveSession(topic);
    }
  });

  return cardEl;
}

function renderDeck(data: GenerationResponse, topic: string) {
  flashcardsContainer.innerHTML = '';
  
  // Render Overview
  overviewTitle.textContent = topic;
  overviewText.innerHTML = data.overview;
  overviewSources.innerHTML = (data.overviewSources || []).map(s => `
    <a href="${sanitizeUrl(s.url)}" target="_blank" rel="noopener noreferrer" class="source-link">
      <span class="material-symbols-rounded" style="font-size: 14px; margin-right: 4px;">link</span>
      ${s.title}
    </a>
  `).join('');
  
  // Render Cards
  cardCountLabel.textContent = data.flashcards.length.toString();
  data.flashcards.forEach((card, index) => {
    flashcardsContainer.appendChild(createCardElement(card, index, topic));
  });
  
  updateStudyProgress();
}

async function handleGenerate(isRegenerate = false) {
  const topic = topicInput.value.trim() || currentTopic;
  const quantity = quantitySelector.value;
  
  if (!topic) return alert("Enter a subject first.");
  if (generateButton.disabled || regenerateCardsButton.disabled) return;

  if (isRegenerate) {
    regenerateCardsButton.disabled = true;
  } else {
    generateButton.disabled = true;
    usedTerms.clear(); // Fresh start for new subject
  }
  
  startLoadingSimulation();
  setAiBusy(true);

  try {
    const ai = aiClient();
    
    // Construct avoid list
    const avoidListStr = Array.from(usedTerms).length > 0 
      ? `DO NOT use or repeat the following terms as they have already been generated for this user: ${Array.from(usedTerms).join(', ')}.`
      : "";

    const systemInstruction = `You are a world-class academic expert. 
      Subject: "${topic}".
      Difficulty: ${selectedDifficulty.toUpperCase()}.

      CRITICAL TASK: 
      1. Provide a comprehensive 'overview' summary of the subject based on reliable, established knowledge.
      2. Provide 'overviewSources' (2-3 links) to reliable academic or established news sources.
      3. Generate exactly ${quantity} info cards with accurate 'term', 'definition', and known reliable 'sources' for EACH; omit any source whose URL you do not know.
      
      ACCURACY WARNING: 
      Strictly avoid hallucinations. If you are unsure about a specific detail or source, omit it rather than providing incorrect information. All content must be educational and accurate. Live web search is unavailable; do not claim to have searched or verified sources in real time.

      ${avoidListStr}
      Focus on fresh content, alternative perspectives, or deeper concepts related to the subject.

      Format: JSON { "overview": string, "overviewSources": [{url, title}], "flashcards": [{term, definition, sources: [{url, title}]}] }`;

    const result = await ai.models.generateContent({
      model: selectedModel,
      contents: `Generate ${isRegenerate ? 'a fresh set of' : 'a mastery'} deck for: ${topic}`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overview: { type: Type.STRING },
            overviewSources: {
              type: Type.ARRAY,
              items: { type: Type.OBJECT, properties: { url: { type: Type.STRING }, title: { type: Type.STRING } }, required: ["url", "title"] }
            },
            flashcards: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  term: { type: Type.STRING },
                  definition: { type: Type.STRING },
                  sources: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { url: { type: Type.STRING }, title: { type: Type.STRING } }, required: ["url", "title"] } }
                },
                required: ["term", "definition", "sources"]
              }
            }
          },
          required: ["overview", "overviewSources", "flashcards"]
        }
      },
    });

    const data: GenerationResponse = JSON.parse(result.text || '{}');
    
    // Add new terms to usedTerms
    data.flashcards.forEach(card => usedTerms.add(card.term.toLowerCase()));

    if (!isRegenerate) activeDeckId = null;
    deckDifficulty = selectedDifficulty;
    currentTopic = topic;
    currentDeck = data;
    viewedCards.clear();
    renderDeck(data, topic);
    saveSession(topic);
    stopLoadingSimulation();
    regenerateCardsButton.classList.remove('hidden');
    tenMoreButton.classList.remove('hidden');
    
    // Uncollapse panels once content is ready
    overviewSection.classList.remove('is-collapsed');
    resultsSection.classList.remove('is-collapsed');
    
  } catch (error: any) {
    console.error(error);
    stopLoadingSimulation();
    showAiError(error);
  } finally {
    setAiBusy(false);
    void refreshUsage();
  }
}

async function handleMoreInfo() {
  if (!currentTopic || moreInfoButton.disabled) return;
  
  moreInfoButton.disabled = true;
  setAiBusy(true);
  const originalHtml = moreInfoButton.innerHTML;
  moreInfoButton.innerHTML = `<span class="material-symbols-rounded" style="animation: spin 1s infinite linear;">sync</span> Researching...`;
  
  try {
    const ai = aiClient();
    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: `Provide more advanced or niche historical/technical information about: ${currentTopic}. Focus on depth and established knowledge. Live web search is unavailable; do not claim real-time verification.`,
      config: {
        systemInstruction: "You are extending a study overview. Provide only the new, well-established information. Keep it under 150 words."
      }
    });

    const newText = response.text || "";
    const container = document.createElement('div');
    container.style.marginTop = "20px";
    container.style.paddingTop = "10px";
    container.innerHTML = `<strong>Extended Insights:</strong><br>${newText}`;
    overviewText.appendChild(container);
    
    // Save updated overview text in session
    if (currentDeck) {
      currentDeck.overview = overviewText.innerHTML;
      saveSession(currentTopic);
    }
  } catch (e) {
    console.error("Failed to fetch more info", e);
    showAiError(e);
  } finally {
    setAiBusy(false);
    void refreshUsage();
    moreInfoButton.innerHTML = originalHtml;
  }
}

async function handleTenMore() {
  if (!currentTopic || !currentDeck || tenMoreButton.disabled) return;
  
  tenMoreButton.disabled = true;
  setAiBusy(true);
  const originalHtml = tenMoreButton.innerHTML;
  tenMoreButton.innerHTML = `<span class="material-symbols-rounded" style="animation: spin 1s infinite linear;">sync</span> Growing Deck...`;
  
  try {
    const ai = aiClient();
    
    const avoidListStr = `DO NOT use or repeat any of these terms: ${Array.from(usedTerms).join(', ')}.`;

    const systemInstruction = `You are extending a study deck. 
      Subject: "${currentTopic}".
      Difficulty: ${selectedDifficulty.toUpperCase()}.

      CRITICAL TASK: 
      Generate exactly 10 NEW info cards that were NOT in the previous set. 
      Focus on more specific details, niche sub-topics, or advanced applications.
      
      ${avoidListStr}

      Format: JSON { "flashcards": [{term, definition, sources: [{url, title}]}] }`;

    const result = await ai.models.generateContent({
      model: selectedModel,
      contents: `Generate 10 additional cards for the ${currentTopic} deck.`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            flashcards: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  term: { type: Type.STRING },
                  definition: { type: Type.STRING },
                  sources: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { url: { type: Type.STRING }, title: { type: Type.STRING } }, required: ["url", "title"] } }
                },
                required: ["term", "definition", "sources"]
              }
            }
          },
          required: ["flashcards"]
        }
      },
    });

    const data = JSON.parse(result.text || '{}');
    const newCards: Flashcard[] = data.flashcards || [];

    // Append to existing deck state
    const startIndex = currentDeck.flashcards.length;
    newCards.forEach((card, i) => {
      const actualIndex = startIndex + i;
      currentDeck!.flashcards.push(card);
      usedTerms.add(card.term.toLowerCase());
      flashcardsContainer.appendChild(createCardElement(card, actualIndex, currentTopic));
    });

    cardCountLabel.textContent = currentDeck.flashcards.length.toString();
    updateStudyProgress();
    saveSession(currentTopic);
    
  } catch (e) {
    console.error("Failed to fetch 10 more cards", e);
    showAiError(e);
  } finally {
    setAiBusy(false);
    void refreshUsage();
    tenMoreButton.innerHTML = originalHtml;
  }
}

// Global Event Listeners
themeToggle.addEventListener('click', () => {
  const current = document.body.className;
  const next = current === 'dark-mode' ? 'light-mode' : 'dark-mode';
  document.body.className = next;
  localStorage.setItem('study_deck_theme', next);
  updateThemeIcon(next);
});

difficultyButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    difficultyButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedDifficulty = (btn as HTMLButtonElement).dataset.level || 'medium';
  });
});

overviewToggle.addEventListener('click', () => overviewSection.classList.toggle('is-collapsed'));
resultsToggle.addEventListener('click', () => resultsSection.classList.toggle('is-collapsed'));

generateButton.addEventListener('click', () => handleGenerate(false));
regenerateCardsButton.addEventListener('click', () => handleGenerate(true));

if (moreInfoButton) {
  moreInfoButton.addEventListener('click', handleMoreInfo);
}

if (tenMoreButton) {
  tenMoreButton.addEventListener('click', handleTenMore);
}

if (clearSubjectButton) {
  clearSubjectButton.addEventListener('click', () => {
    performDeepClear();
  });
}

topicInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    // Provide visual feedback for the generate button
    generateButton.classList.add('active-feedback');
    setTimeout(() => {
      generateButton.classList.remove('active-feedback');
      handleGenerate(false);
    }, 150);
  }
});

// Initialize app
librarySearch.addEventListener('input', renderLibrary);
saveDeckButton.addEventListener('click', () => saveSession(currentTopic));
window.addEventListener('storage', event => { if (event.key === libraryKey) renderLibrary(); });
init();
