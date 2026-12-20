import { useState } from 'react';
import { ArrowLeft, Pin, Search, Folder, Plus, Pencil, Trash2, Eye, EyeOff, LockKeyhole, FileText, Download, Upload } from 'lucide-react';
const uid = () => crypto.randomUUID().toLowerCase();
const EMPTY = [];
const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:ring-indigo-950';
export default function VaultCollections({
  doc = {
    folders: [],
    entries: []
  },
  save,
  busy = false,
  syncControls,
  onMoveOut,
  onExport,
  onImport
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null);
  const [draft, setDraft] = useState({});
  const [revealed, setRevealed] = useState({});
  const folders = doc.folders ?? EMPTY,
    entries = doc.entries ?? EMPTY;
  const chips = [
    {id: 'all', label: 'All'}, {id: 'pinned', label: 'Pinned'},
    ...folders.map(f => ({id: f.id, label: f.name})),
    ...(entries.some(e => !e.folder) ? [{id: '', label: 'Unfiled'}] : [])
  ];
  const selected = chips.find(c => c.id === filter) ?? chips[0];
  const folderId = selected.id === 'all' || selected.id === 'pinned' ? null : selected.id;
  const favourites = selected.id === 'pinned';
  const term = query.trim().toLowerCase();
  const names = new Map(folders.map(f => [f.id, f.name]));
  const filtered = entries.filter(e => (folderId === null || e.folder === folderId) &&
    (!favourites || e.favourite) &&
    [e.title, e.username, names.get(e.folder) || 'Unfiled'].some(value => value?.toLowerCase().includes(term)))
    .sort((a, b) => a.title.localeCompare(b.title));
  const groups = [
    {label: 'Pinned', rows: filtered.filter(e => e.favourite)},
    {label: folderId === null ? 'All items' : selected.label, rows: filtered.filter(e => !e.favourite)}
  ];
  const commit = async next => (await save(next)) === true;
  const [error, setError] = useState('');
  const home = () => {
    setFilter('all');
    setQuery('');
    setRevealed({});
  };
  const closeModal = () => {
    setModal(null);
    setRevealed({});
    setDraft({});
    setError("");
  };
  const openEntry = entry => {
    setRevealed({});
    setDraft(entry ? {
      ...entry
    } : {
      title: '',
      folder: folderId || '',
      username: '',
      secret: '',
      isNote: false,
      favourite: favourites
    });
    setModal({
      type: 'entry',
      id: entry?.id
    });
  };
  const saveEntry = async e => {
    e.preventDefault();
    if (!draft.isNote && !draft.secret) return setError("Enter a password.");
    if (!draft.isNote && !draft.title.trim()) return setError("Enter an item title.");
    const item = {
      ...draft,
      title: (draft.title || '').trim(),
      id: modal.id || uid()
    };
    if (await commit({
      ...doc,
      entries: modal.id ? entries.map(x => x.id === modal.id ? item : x) : [...entries, item]
    })) closeModal();
  };
  const saveFolder = async e => {
    e.preventDefault();
    const name = draft.name.trim();
    if (!name || name.toLowerCase() === 'unfiled' || folders.some(f => f.id !== modal.id && f.name.trim().toLowerCase() === name.toLowerCase())) return setError('Use a unique folder name other than Unfiled.');
    if (await commit({
      ...doc,
      folders: modal.id ? folders.map(f => f.id === modal.id ? {
        ...f,
        name
      } : f) : [...folders, {
        id: uid(),
        name
      }]
    })) closeModal();
  };
  const deleteFolder = async f => {
    if (!window.confirm(`Delete “${f.name}”? Its entries will move to Unfiled.`)) return;
    await commit({
      ...doc,
      folders: folders.filter(x => x.id !== f.id),
      entries: entries.map(x => x.folder === f.id ? {
        ...x,
        folder: ''
      } : x)
    });
    setFilter("all");
  };
  return <div inert={busy} className="mx-auto w-full max-w-6xl p-4 text-slate-900 dark:text-slate-100 sm:p-8">

    <div className="mb-4 text-sm text-slate-500">{syncControls?.(!!modal)}</div>
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <button onClick={() => {
          home();
        }} aria-label="Back to Vault Home" className="rounded-xl p-2 hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowLeft size={19} />
        </button>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-500">Vault</p>
          <h1 className="text-2xl font-bold">{selected.id === 'all' ? 'All items' : selected.label}</h1>
        </div>
      </div>
      <div className="flex gap-2">
        {onImport && <button onClick={onImport} className="rounded-xl border px-3 py-2 text-sm dark:border-slate-700">
          <Upload size={16} className="mr-2 inline" />
          Import
        </button>}
        {onExport && <button onClick={onExport} className="rounded-xl border px-3 py-2 text-sm dark:border-slate-700">
          <Download size={16} className="mr-2 inline" />
          Export
        </button>}
        <button onClick={() => openEntry()} className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">
          <Plus size={16} className="mr-1 inline" />
          Add item
        </button>
      </div>
    </header>

    <details className="mb-5">
      <summary className="mb-3 cursor-pointer text-sm font-semibold">Manage folders</summary>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold">Your folders</h2>
        <button onClick={() => {
          setDraft({
            name: ''
          });
          setModal({
            type: 'folder'
          });
        }} className="text-sm font-semibold text-indigo-600">
          <Plus size={16} className="mr-1 inline" />
          New folder
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {folders.map((f, i) => <article key={f.id} className={`group rounded-2xl border p-4 ${['bg-indigo-50 dark:bg-indigo-950/30', 'bg-emerald-50 dark:bg-emerald-950/30', 'bg-amber-50 dark:bg-amber-950/30', 'bg-rose-50 dark:bg-rose-950/30'][i % 4]} border-slate-200 dark:border-slate-800`}>
          <div className="flex justify-between">
            <button onClick={() => setFilter(f.id)} className="flex items-center gap-2 font-semibold">
              <Folder size={18} />
              {f.name}
            </button>
            <div className="flex gap-3">
              <button aria-label="Rename folder" onClick={() => {
                setDraft({
                  name: f.name
                });
                setModal({
                  type: 'folder',
                  id: f.id
                });
              }}>
                <Pencil size={15} />
              </button>
              <button aria-label="Delete folder" onClick={() => deleteFolder(f)}>
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">{entries.filter(e => e.folder === f.id).length} items</p>
        </article>)}
      </div>
    </details>

    <section>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} type="search" aria-label="Search Vault" placeholder="Search titles, folders or usernames" className={`${inputClass} pl-9`} />
        </label>
        <span className="text-sm text-slate-500">{filtered.length} {filtered.length === 1 ? 'item' : 'items'}</span>
        <div className="flex w-full gap-2 overflow-x-auto py-1">
          {chips.map(chip => <button key={chip.id} aria-pressed={selected.id === chip.id}
            onClick={() => { setFilter(chip.id); setRevealed({}); }}
            className="shrink-0 rounded-full bg-slate-100 px-3 py-2 text-sm font-medium aria-pressed:bg-slate-950 aria-pressed:text-white dark:bg-slate-800 dark:aria-pressed:bg-white dark:aria-pressed:text-black">
            {chip.id === 'pinned' && <Pin className="mr-1 inline" size={14} />}
            {chip.label}
          </button>)}
        </div>
      </div>
      {groups.filter(g => g.rows.length).map(({label, rows}, index) => <section key={index} className="mb-6">
        <h2 className="mb-3 text-lg font-bold">{label}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(item => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600 dark:bg-indigo-950">
              {item.isNote ? <FileText size={18} /> : <LockKeyhole size={18} />}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="truncate font-semibold">
                <button onClick={() => openEntry(item)}>{item.title || (item.isNote ? "Untitled note" : "Untitled password")}</button>
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {folders.find(f => f.id === item.folder)?.name || 'Unfiled'}
                {item.username ? ` · ${item.username}` : ''}
              </p>
            </div>
            <button aria-label={item.favourite ? "Unpin" : "Pin"} onClick={() => commit({
              ...doc,
              entries: entries.map(x => x.id === item.id ? {
                ...x,
                favourite: !x.favourite
              } : x)
            })} className={item.favourite ? 'text-amber-500' : 'text-slate-400'}>
              <Pin size={17} fill={item.favourite ? 'currentColor' : 'none'} />
            </button>
            {item.isNote && <button type="button" disabled={busy} onClick={()=>onMoveOut(item)}
              className="rounded-lg px-2 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-300">
              Move to Notes
            </button>}
            <button onClick={() => openEntry(item)} aria-label="Edit item">
              <Pencil size={16} />
            </button>
          </div>
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800">
            <span className="flex-1 truncate">
              {item.isNote ? revealed[item.id] ? item.secret : '••••••••' : revealed[item.id] ? item.secret : '••••••••••••'}
            </span>
            <button aria-label={revealed[item.id] ? "Hide secret" : "Reveal secret"} onClick={() => setRevealed({
              ...revealed,
              [item.id]: !revealed[item.id]
            })}>
              {revealed[item.id] ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </article>)}
      </div>
      </section>)}
      {filtered.length === 0 && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-slate-500">No items found.</p>}
    </section>

    {modal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="Vault editor">
      <section className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">
            {modal.type === 'folder' ? modal.id ? 'Rename folder' : 'New folder' : modal.id ? 'Edit item' : 'Add item'}
          </h2>
          <button type="button" disabled={busy} onClick={() => { if (window.confirm("Discard changes and return to Vault?")) closeModal(); }} className="text-sm text-indigo-500">Cancel</button>
          {modal.type === 'entry' && <button form="vault-item" type="submit" disabled={busy}
            className="rounded-full bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Save</button>}
        </div>
        {error && <p role="alert" className="my-3 text-red-500">{error}</p>}
        {modal.type === 'folder' ? <form onSubmit={saveFolder} className="space-y-4">
          <input autoFocus className={inputClass} placeholder="Folder name" value={draft.name || ''} onChange={e => setDraft({
            ...draft,
            name: e.target.value
          })} />
          <button disabled={busy} className="w-full rounded-xl bg-indigo-600 py-2.5 font-semibold text-white">Save folder</button>
        </form> : <form id="vault-item" onSubmit={saveEntry} className="min-h-0 space-y-3 overflow-y-auto pb-2">
          <input autoFocus={!draft.isNote} required={!draft.isNote} className={inputClass} placeholder={draft.isNote ? "Title (optional)" : "Title"} value={draft.title || ''} onChange={e => setDraft({
            ...draft,
            title: e.target.value
          })} />
          <select className={inputClass} value={draft.folder || ''} onChange={e => setDraft({
            ...draft,
            folder: e.target.value
          })}>
            <option value="">Unfiled</option>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!!modal.id} checked={!!draft.isNote} onChange={e => setDraft({
              ...draft,
              isNote: e.target.checked
            })} />
            Note
          </label>
          {!draft.isNote && <input className={inputClass} placeholder="Username (optional)" value={draft.username || ''} onChange={e => setDraft({
            ...draft,
            username: e.target.value
          })} />}
          {draft.sourceBody && <p className="text-sm text-gray-500">Original formatting preserved. Move back to Notes to edit the body.</p>}
          {draft.isNote ? <textarea readOnly={!!draft.sourceBody} rows={4} className={inputClass} spellCheck={false} placeholder="Note content (optional)" value={draft.secret || ''} onChange={e => setDraft({
            ...draft,
            secret: e.target.value
          })} /> : <input required type="password" className={inputClass} autoComplete="new-password" placeholder="Password" value={draft.secret || ''} onChange={e => setDraft({
            ...draft,
            secret: e.target.value
          })} />}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!draft.favourite} onChange={e => setDraft({
              ...draft,
              favourite: e.target.checked
            })} />
            Pinned
          </label>
        </form>}
      </section>
    </div>}


  </div>;
}
