import React, { createContext, useContext, useState, ReactNode } from 'react';
import { Advance } from '../types';
import { INITIAL_ADV, SETTINGS_DEFAULT } from '../lib/data';

interface AppState {
  advances: Advance[];
  settings: Record<string, boolean>;
  loading: boolean;
  syncStatus: 'loading' | 'saved' | 'saving' | 'error';
  page: string;
  setPage: (p: string, extra?: any) => void;
  pageExtra: any;
  updateSettings: (k: string, v: boolean) => void;
  addAdvance: (a: Advance) => void;
  updateAdvance: (id: string, partial: Partial<Advance>) => void;
  toast: (msg: string, type?: string) => void;
  toastState: { msg: string; type: string; show: boolean };
  modal: { title: string; desc: ReactNode; actions: ReactNode; show: boolean };
  openModal: (title: string, desc: ReactNode, actions: ReactNode) => void;
  closeModal: () => void;
  drawer: { hdr: ReactNode; body: ReactNode; foot: ReactNode; show: boolean };
  openDrawer: (hdr: ReactNode, body: ReactNode, foot?: ReactNode) => void;
  closeDrawer: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: (o: boolean) => void;
}

const AppContext = createContext<AppState | null>(null);

export const AppProvider = ({ children }: { children: ReactNode }) => {
  const [advances, setAdvances] = useState<Advance[]>(INITIAL_ADV);
  const [settings, setSettings] = useState<Record<string, boolean>>(SETTINGS_DEFAULT);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<'loading' | 'saved' | 'saving' | 'error'>('loading');

  const [page, setPageInternal] = useState('dashboard');
  const [pageExtra, setPageExtra] = useState<any>({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  
  const [toastState, setToastState] = useState({ msg: '', type: '', show: false });
  const [modal, setModal] = useState({ title: '', desc: null as ReactNode, actions: null as ReactNode, show: false });
  const [drawer, setDrawer] = useState({ hdr: null as ReactNode, body: null as ReactNode, foot: null as ReactNode, show: false });

  React.useEffect(() => {
    let active = true;
    fetch('/api/state')
      .then((res) => {
        if (!res.ok) throw new Error('State API failed');
        return res.json();
      })
      .then((state) => {
        if (!active) return;
        setAdvances(Array.isArray(state.advances) ? state.advances : INITIAL_ADV);
        setSettings(state.settings && typeof state.settings === 'object' ? state.settings : SETTINGS_DEFAULT);
        setSyncStatus('saved');
      })
      .catch(() => {
        if (!active) return;
        setSyncStatus('error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const persistState = async (nextAdvances: Advance[], nextSettings: Record<string, boolean>) => {
    setSyncStatus('saving');
    try {
      const response = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ advances: nextAdvances, settings: nextSettings })
      });
      if (!response.ok) throw new Error('State save failed');
      const saved = await response.json();
      setAdvances(Array.isArray(saved.advances) ? saved.advances : nextAdvances);
      setSettings(saved.settings && typeof saved.settings === 'object' ? saved.settings : nextSettings);
      setSyncStatus('saved');
    } catch {
      setSyncStatus('error');
      toast('บันทึกข้อมูลลงเซิร์ฟเวอร์ไม่สำเร็จ', 'err');
    }
  };

  const toast = (msg: string, type = '') => {
    setToastState({ msg, type, show: true });
    setTimeout(() => setToastState(s => ({ ...s, show: false })), 2600);
  };

  const setPage = (p: string, extra?: any) => {
    setPageInternal(p);
    setPageExtra(extra || {});
    setSidebarOpen(false);
    window.scrollTo(0, 0);
  };

  return (
    <AppContext.Provider value={{
      advances, settings, loading, syncStatus, page, setPage, pageExtra,
      updateSettings: (k, v) => setSettings(s => {
        const next = { ...s, [k]: v };
        void persistState(advances, next);
        return next;
      }),
      addAdvance: (a) => setAdvances(prev => {
        const next = [...prev, a];
        void persistState(next, settings);
        return next;
      }),
      updateAdvance: (id, partial) => setAdvances(prev => {
        const next = prev.map(a => a.id === id ? { ...a, ...partial } : a);
        void persistState(next, settings);
        return next;
      }),
      toast, toastState,
      modal, openModal: (title, desc, actions) => setModal({ title, desc, actions, show: true }), closeModal: () => setModal(m => ({ ...m, show: false })),
      drawer, openDrawer: (hdr, body, foot) => setDrawer({ hdr, body, foot, show: true }), closeDrawer: () => setDrawer(d => ({ ...d, show: false })),
      sidebarOpen, setSidebarOpen
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext)!;
