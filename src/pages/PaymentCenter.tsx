import React from 'react';
import { useApp } from '../context/AppContext';
import { AdvanceDetailView } from '../components/AdvanceDetailView';
import { fmt, fmtD, SBadge, UserAvt } from '../lib/utils';
import { USERS } from '../lib/data';
import { uploadFileToServer } from '../lib/files';

export const PaymentCenter = () => {
  const { advances, openDrawer, updateAdvance, toast } = useApp();
  const data = advances.filter(r => r.status === 'WAITING_TRANSFER');

  const ActionButton = ({ id }: { id: string }) => {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const advance = advances.find(r => r.id === id);
    const employee = USERS.find(u => u.id === advance?.empId);
    const payeeBank = advance?.payeeBank || employee?.bank || 'BANK';
    const payeeBankNo = advance?.payeeBankNo || employee?.bankNo || '';
    const payeeAccountName = advance?.payeeAccountName || advance?.empName || employee?.name || '';

    const handleSlipUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file || !advance) return;

      try {
        const storedFile = await uploadFileToServer(file, {
          relatedId: id,
          relatedType: 'PAYMENT_SLIP',
          source: 'PaymentCenter'
        });
        const ref = `PAY-${Date.now().toString().slice(-8)}`;
        updateAdvance(id, {
          pay: {
            bank: payeeBank,
            amount: advance.appAmount,
            date: new Date().toISOString().substring(0, 10),
            ref,
            slip: storedFile.originalName,
            slipFileId: storedFile.id,
            slipUrl: storedFile.url,
            mimeType: storedFile.mimeType
          },
          status: 'WAITING_CLEARANCE'
        });
        toast(`อัปโหลด slip และบันทึกการโอน ${id} สำเร็จ`, 'ok');
      } catch (error: any) {
        toast(error.message || 'อัปโหลด slip ไม่สำเร็จ', 'err');
      } finally {
        event.target.value = '';
      }
    };

    return (
      <div className="upz" onClick={() => inputRef.current?.click()}>
        <input ref={inputRef} type="file" accept="image/*,application/pdf" style={{ display: 'none' }} onChange={handleSlipUpload} />
        <div style={{ fontSize: '13px', color: 'var(--p)', fontWeight: 600 }}>📎 Upload Slip การโอน</div>
        <div style={{ fontSize: '11px', color: 'var(--tm)' }}>เลือกไฟล์ slip จริงเพื่อบันทึกลงฐานข้อมูลและส่งต่อ Clearance</div>
      </div>
    );
  };

  const handleOpenAdv = (id: string) => {
    openDrawer(
      <AdvanceDetailView.Header id={id} />,
      <AdvanceDetailView.Body id={id} />,
      <AdvanceDetailView.Footer id={id} />
    );
  };

  return (
    <>
      <div className="ph"><div><h2>Payment Center</h2><p>รอโอนเงิน {data.length} รายการ</p></div></div>
      {!data.length ? (
        <div style={{ textAlign: 'center', padding: '52px', color: 'var(--tm)' }}>
          <div style={{ fontSize: '48px', marginBottom: '12px' }}>💸</div><div style={{ fontSize: '14px' }}>ไม่มีรายการรอโอนเงิน</div>
        </div>
      ) : (
        <div className="cg">
          {data.map(r => {
            const u = USERS.find(x => x.id === r.empId);
            return (
              <div key={r.id} className="apvc">
                <div className="flb" style={{ marginBottom: '10px' }}>
                  <div><div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--p)' }}>{r.id}</div><div style={{ fontSize: '11px', color: 'var(--tm)' }}>{fmtD(r.reqDate)}</div></div>
                  <SBadge status={r.status} date={r.dueDate} />
                </div>
                <div className="fl" style={{ gap: '8px', marginBottom: '8px' }}>
                  <UserAvt ini={r.empName.substring(0, 2)} size={32} />
                  <div><div style={{ fontSize: '13px', fontWeight: 600 }}>{r.empName}</div><div style={{ fontSize: '11px', color: 'var(--ts)' }}>{r.empDept}</div></div>
                </div>
          <div style={{ background: 'var(--soft)', borderRadius: 'var(--rs)', padding: '11px', marginBottom: '12px', border: '1.5px solid var(--bdr)' }}>
                  <div style={{ fontSize: '10.5px', color: 'var(--tm)' }}>บัญชีปลายทาง</div>
                  <div style={{ fontSize: '13px', fontWeight: 700 }}>{r.payeeBank || u?.bank || '–'}</div>
                  <div style={{ fontSize: '12px', letterSpacing: '2px' }}>{r.payeeBankNo || u?.bankNo || '–'}</div>
                  <div style={{ fontSize: '11px', color: 'var(--ts)' }}>{r.payeeAccountName || u?.name}</div>
                </div>
                <div className="flb" style={{ marginBottom: '12px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--tm)' }}>ยอดโอน</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: 'var(--p)' }}>฿{fmt(r.appAmount)}</div>
                </div>
                <ActionButton id={r.id} />
                <button className="btn btn-o btn-sm" style={{ width: '100%', marginTop: '7px', justifyContent: 'center' }} onClick={() => handleOpenAdv(r.id)}>ดูรายละเอียด</button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
};
