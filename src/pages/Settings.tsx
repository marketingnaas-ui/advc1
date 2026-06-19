import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { USERS, PROJECTS, CATS } from '../lib/data';
import { fmtM, UserAvt } from '../lib/utils';
import { Category, Project, User } from '../types';

const loadStore = async <T,>(key: string, seed: T): Promise<T> => {
  const response = await fetch(`/api/store/${key}`);
  if (!response.ok) throw new Error(`Load ${key} failed`);
  const data = await response.json();
  if (Array.isArray(seed)) return (Array.isArray(data) && data.length > 0 ? data : seed) as T;
  return (data && typeof data === 'object' ? data : seed) as T;
};

const saveStore = async <T,>(key: string, value: T): Promise<T> => {
  const response = await fetch(`/api/store/${key}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  });
  if (!response.ok) throw new Error(`Save ${key} failed`);
  return response.json();
};

export const Settings = () => {
  const { settings, updateSettings, toast } = useApp();
  const [managedUsers, setManagedUsers] = useState<User[]>(USERS);
  const [managedProjects, setManagedProjects] = useState<Project[]>(PROJECTS);
  const [managedCategories, setManagedCategories] = useState<Category[]>(CATS);
  const [signatureOwner, setSignatureOwner] = useState('วิภา ทองสุข');
  const [approvalThreshold, setApprovalThreshold] = useState(5000);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadStore<User[]>('master-users', USERS),
      loadStore<Project[]>('master-projects', PROJECTS),
      loadStore<Category[]>('master-categories', CATS),
      loadStore('approval-matrix', { signatureOwner: 'วิภา ทองสุข', autoApproveThreshold: 5000 })
    ])
      .then(([users, projects, categories, matrix]) => {
        if (!active) return;
        setManagedUsers(users);
        setManagedProjects(projects);
        setManagedCategories(categories);
        setSignatureOwner(matrix.signatureOwner || 'วิภา ทองสุข');
        setApprovalThreshold(Number(matrix.autoApproveThreshold) || 5000);
      })
      .catch(() => toast('โหลดข้อมูลตั้งค่าจากฐานข้อมูลไม่สำเร็จ', 'err'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const togSet = (k: string) => {
    updateSettings(k, !settings[k]);
    toast(`${!settings[k] ? 'เปิด' : 'ปิด'}: ${k}`, 'ok');
  };

  const persistUsers = async (next: User[]) => {
    setManagedUsers(next);
    await saveStore('master-users', next);
    toast('บันทึกข้อมูลผู้ใช้ลงฐานข้อมูลแล้ว', 'ok');
  };

  const persistProjects = async (next: Project[]) => {
    setManagedProjects(next);
    await saveStore('master-projects', next);
    toast('บันทึกข้อมูลโปรเจกต์ลงฐานข้อมูลแล้ว', 'ok');
  };

  const persistCategories = async (next: Category[]) => {
    setManagedCategories(next);
    await saveStore('master-categories', next);
    toast('บันทึกหมวดค่าใช้จ่ายลงฐานข้อมูลแล้ว', 'ok');
  };

  const addUser = async () => {
    const name = window.prompt('ชื่อผู้ใช้ใหม่');
    if (!name) return;
    const dept = window.prompt('แผนก', 'ฝ่ายปฏิบัติการ') || 'ฝ่ายปฏิบัติการ';
    const role = window.prompt('Role', 'employee') || 'employee';
    const bank = window.prompt('ธนาคาร', 'กสิกรไทย') || 'กสิกรไทย';
    const bankNo = window.prompt('เลขบัญชี', '') || '';
    const next: User = {
      id: `U${Date.now()}`,
      name,
      dept,
      role,
      bank,
      bankNo,
      ini: name.trim().slice(0, 2)
    };
    await persistUsers([...managedUsers, next]);
  };

  const editUser = async (user: User) => {
    const name = window.prompt('แก้ชื่อผู้ใช้', user.name);
    if (!name) return;
    const dept = window.prompt('แก้แผนก', user.dept) || user.dept;
    const role = window.prompt('แก้ Role', user.role) || user.role;
    const bank = window.prompt('แก้ธนาคาร', user.bank) || user.bank;
    const bankNo = window.prompt('แก้เลขบัญชี', user.bankNo) || user.bankNo;
    await persistUsers(managedUsers.map(item => item.id === user.id ? {
      ...item,
      name,
      dept,
      role,
      bank,
      bankNo,
      ini: name.trim().slice(0, 2)
    } : item));
  };

  const addProject = async () => {
    const name = window.prompt('ชื่อโปรเจกต์ใหม่');
    if (!name) return;
    const budget = Number(window.prompt('งบประมาณ', '0') || 0);
    await persistProjects([...managedProjects, { id: `P${Date.now()}`, name, budget }]);
  };

  const editProject = async (project: Project) => {
    const name = window.prompt('แก้ชื่อโปรเจกต์', project.name);
    if (!name) return;
    const budget = Number(window.prompt('แก้งบประมาณ', String(project.budget)) || project.budget);
    await persistProjects(managedProjects.map(item => item.id === project.id ? { ...item, name, budget } : item));
  };

  const addCategory = async () => {
    const name = window.prompt('ชื่อหมวดใหม่');
    if (!name) return;
    const color = window.prompt('สี HEX', '#2f8f83') || '#2f8f83';
    await persistCategories([...managedCategories, { id: `C${Date.now()}`, name, color }]);
  };

  const editCategory = async (category: Category) => {
    const name = window.prompt('แก้ชื่อหมวด', category.name);
    if (!name) return;
    const color = window.prompt('แก้สี HEX', category.color) || category.color;
    await persistCategories(managedCategories.map(item => item.id === category.id ? { ...item, name, color } : item));
  };

  const saveSignatureOwner = async () => {
    const nextOwner = window.prompt('ผู้มีอำนาจลงนาม', signatureOwner);
    if (!nextOwner) return;
    setSignatureOwner(nextOwner);
    await saveStore('approval-matrix', { signatureOwner: nextOwner, autoApproveThreshold: approvalThreshold });
    toast('บันทึกลายเซ็นผู้มีอำนาจลงฐานข้อมูลแล้ว', 'ok');
  };

  const saveApprovalMatrix = async () => {
    const nextThreshold = Number(window.prompt('วงเงินอนุมัติอัตโนมัติ', String(approvalThreshold)) || approvalThreshold);
    setApprovalThreshold(nextThreshold);
    await saveStore('approval-matrix', { signatureOwner, autoApproveThreshold: nextThreshold });
    toast('บันทึก Approval Matrix ลงฐานข้อมูลแล้ว', 'ok');
  };

  return (
    <>
      <div className="ph"><div><h2>Settings</h2><p>ตั้งค่าระบบ ClearAdvance PRO V2</p></div></div>
      <div className="g2" style={{ alignItems: 'start' }}>
        <div>
          <div className="card" style={{ marginBottom: '14px' }}>
            <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--p)', marginBottom: '12px' }}>👥 User Management</div>
            <div className="tw">
              <table className="dt">
                <thead><tr><th>ชื่อ</th><th>แผนก</th><th>Role</th><th>สถานะ</th><th></th></tr></thead>
                <tbody>
                  {managedUsers.map(u => (
                    <tr key={u.id}>
                      <td><div className="fl" style={{ gap: '6px' }}><UserAvt ini={u.ini} size={24} /><span style={{ fontSize: '12.5px' }}>{u.name}</span></div></td>
                      <td style={{ fontSize: '11.5px' }}>{u.dept}</td>
                      <td><span className="tag">{u.role}</span></td>
                      <td><span className="badge bk">active</span></td>
                      <td><button className="btn btn-g btn-xs" onClick={() => void editUser(u)}>แก้ไข</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button className="btn btn-p btn-sm" style={{ marginTop: '10px' }} onClick={() => void addUser()} disabled={loading}>+ เพิ่มผู้ใช้</button>
          </div>
          <div className="card">
            <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--p)', marginBottom: '12px' }}>🏗 Project Management</div>
            {managedProjects.map(p => (
              <div key={p.id} className="flb" style={{ padding: '8px 0', borderBottom: '1px solid var(--bdr)' }}>
                <div><div style={{ fontSize: '13px', fontWeight: 600 }}>{p.name}</div><div style={{ fontSize: '11px', color: 'var(--tm)' }}>Budget ฿{fmtM(p.budget)}</div></div>
                <button className="btn btn-g btn-xs" onClick={() => void editProject(p)}>แก้ไข</button>
              </div>
            ))}
            <button className="btn btn-p btn-sm" style={{ marginTop: '10px' }} onClick={() => void addProject()} disabled={loading}>+ เพิ่มโปรเจกต์</button>
          </div>
        </div>
        
        <div>
          <div className="card" style={{ marginBottom: '14px' }}>
            <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--p)', marginBottom: '12px' }}>📂 Category Management</div>
            {managedCategories.map(ct => (
              <div key={ct.id} className="flb" style={{ padding: '7px 0', borderBottom: '1px solid var(--bdr)' }}>
                <div className="fl" style={{ gap: '7px' }}><div style={{ width: '12px', height: '12px', borderRadius: '3px', background: ct.color, flexShrink: 0 }}></div><span style={{ fontSize: '13px' }}>{ct.name}</span></div>
                <button className="btn btn-g btn-xs" onClick={() => void editCategory(ct)}>แก้ไข</button>
              </div>
            ))}
            <button className="btn btn-p btn-sm" style={{ marginTop: '10px' }} onClick={() => void addCategory()} disabled={loading}>+ เพิ่มหมวด</button>
          </div>
          
          <div className="card" style={{ marginBottom: '14px' }}>
            <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--p)', marginBottom: '12px' }}>🔔 Notification Settings</div>
            {[
              { k: 'lineNotif', l: 'LINE Notification', d: 'แจ้งเตือนผ่าน LINE Official Account' },
              { k: 'emailNotif', l: 'Email Notification', d: 'แจ้งเตือนทางอีเมล' },
              { k: 'autoOCR', l: 'Auto OCR', d: 'อ่านข้อมูล Slip / ใบเสร็จอัตโนมัติ' },
              { k: 'overdueAlert', l: 'Overdue Alert', d: 'แจ้งเตือนรายการเกินกำหนด' },
              { k: 'auditLog', l: 'Audit Log', d: 'บันทึกทุก Action ในระบบ' }
            ].map(s => (
              <div key={s.k} className="set-row">
                <div><div className="set-lb">{s.l}</div><div className="set-d">{s.d}</div></div>
                <button type="button" aria-pressed={Boolean(settings[s.k])} className={`toggle ${settings[s.k] ? 'on' : ''}`} onClick={() => togSet(s.k)}></button>
              </div>
            ))}
          </div>
          
          <div className="card">
            <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--p)', marginBottom: '12px' }}>🔐 Approval Matrix</div>
            <div className="set-row"><div><div className="set-lb">โหมดอนุมัติ</div><div className="set-d">Single Approver</div></div><span className="badge bk">Single</span></div>
            <div className="set-row"><div><div className="set-lb">วงเงินอัตโนมัติ</div><div className="set-d">ต่ำกว่า ฿{fmtM(approvalThreshold)} อนุมัติอัตโนมัติ</div></div><span className="badge bp">Active</span></div>
            <div className="set-row"><div><div className="set-lb">Signature Management</div><div className="set-d">ผู้มีอำนาจอนุมัติ: {signatureOwner}</div></div><button className="btn btn-o btn-xs" onClick={() => void saveSignatureOwner()}>จัดการ</button></div>
            <button className="btn btn-p btn-sm" style={{ width: '100%', marginTop: '10px', justifyContent: 'center' }} onClick={() => void saveApprovalMatrix()}>แก้ไข Approval Matrix</button>
          </div>
        </div>
      </div>
    </>
  );
};
