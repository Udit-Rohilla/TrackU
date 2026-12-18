import { useMemo, useState } from 'react';
import { ArrowLeft, Star, Search, Folder, Plus, Pencil, Trash2, Eye, EyeOff, LockKeyhole, FileText, Download, Upload } from 'lucide-react';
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
  const [folderId, setFolderId] = useState(null);
  const [query, setQuery] = useState('');
  const [favourites, setFavourites] = useState(false);
  const [modal, setModal] = useState(null);
  const [draft, setDraft] = useState({});
  const [revealed, setRevealed] = useState({});
  const folders = doc.folders ?? EMPTY,
    entries = doc.entries ?? EMPTY;
  const activeFolder = folders.find(f => f.id === folderId);
  const filtered = useMemo(() => entries.filter(e => (folderId === null || e.folder === folderId) && (!favourites || e.favourite) && `${e.title} ${folders.find(f => f.id === e.folder)?.name || 'Unfiled'} ${e.username || ''}`.toLowerCase().includes(query.toLowerCase())), [entries, folders, folderId, favourites, query]);
  const commit = async next => (await save(next)) === true;
  const [error, setError] = useState('');
  const home = () => {
    setFolderId(null);
    setFavourites(false);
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
    if (!draft.title.trim()) return setError("Enter an item title.");
    const item = {
      ...draft,
      title: draft.title.trim(),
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
    setFolderId(null);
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
          <h1 className="text-2xl font-bold">{activeFolder?.name || 'Collections'}</h1>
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

    {!activeFolder && <section className="mb-8">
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
            <button onClick={() => setFolderId(f.id)} className="flex items-center gap-2 font-semibold">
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
    </section>}

    <section>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} type="search" aria-label="Search Vault" placeholder="Search titles, folders or usernames" className={`${inputClass} pl-9`} />
        </label>
        <button onClick={() => setFavourites(!favourites)} className={`rounded-xl border px-3 py-2.5 text-sm ${favourites ? 'border-amber-300 bg-amber-50 text-amber-700' : 'dark:border-slate-700'}`}>
          <Star size={16} className="mr-1 inline" />
          Favourites
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map(item => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600 dark:bg-indigo-950">
              {item.isNote ? <FileText size={18} /> : <LockKeyhole size={18} />}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="truncate font-semibold">
                <button onClick={() => openEntry(item)}>{item.title || "Untitled"}</button>
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {folders.find(f => f.id === item.folder)?.name || 'Unfiled'}
                {item.username ? ` · ${item.username}` : ''}
              </p>
            </div>
            <button aria-label="Toggle favourite" onClick={() => commit({
              ...doc,
              entries: entries.map(x => x.id === item.id ? {
                ...x,
                favourite: !x.favourite
              } : x)
            })} className={item.favourite ? 'text-amber-500' : 'text-slate-400'}>
              <Star size={17} fill={item.favourite ? 'currentColor' : 'none'} />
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
      {filtered.length === 0 && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-slate-500">No items found.</p>}
    </section>

    {modal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="Vault editor">
      <section className="max-h-[90dvh] overflow-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900">
        <div className="mb-5 flex justify-between">
          <h2 className="text-lg font-bold">
            {modal.type === 'folder' ? modal.id ? 'Rename folder' : 'New folder' : modal.id ? 'Edit item' : 'Add item'}
          </h2>
          <button disabled={busy} className="inline-flex items-center gap-1 text-indigo-500" onClick={() => {
            if (window.confirm('Discard changes and go back to Vault?')) {
              closeModal();
              home();
            }
          }}>
            <ArrowLeft size={16} />
             Vault home
          </button>
        </div>
        {error && <p role="alert" className="my-3 text-red-500">{error}</p>}
        {modal.type === 'folder' ? <form onSubmit={saveFolder} className="space-y-4">
          <input autoFocus className={inputClass} placeholder="Folder name" value={draft.name || ''} onChange={e => setDraft({
            ...draft,
            name: e.target.value
          })} />
          <button disabled={busy} className="w-full rounded-xl bg-indigo-600 py-2.5 font-semibold text-white">Save folder</button>
        </form> : <form onSubmit={saveEntry} className="space-y-3">
          <input autoFocus required className={inputClass} placeholder="Title" value={draft.title || ''} onChange={e => setDraft({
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
          {draft.isNote ? <textarea readOnly={!!draft.sourceBody} required={!draft.sourceBody} rows={4} className={inputClass} spellCheck={false} placeholder="Note content" value={draft.secret || ''} onChange={e => setDraft({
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
            Favourite
          </label>
          <button disabled={busy} className="w-full rounded-xl bg-indigo-600 py-2.5 font-semibold text-white">Save item</button>
        </form>}
      </section>
    </div>}


  </div>;
}
