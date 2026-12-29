import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createPlatformApp } from '../src/server/app.ts';

async function apiReq(
  baseUrl: string,
  method: string,
  route: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; json: any; buffer: Buffer }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ab = await res.arrayBuffer();
  const buffer = Buffer.from(ab);
  let json: any = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    json = JSON.parse(buffer.toString('utf8'));
  }
  return { status: res.status, json, buffer };
}

test('End-to-End Platform Conformance: Auth, Isolation, Full Workflows, KPI Exports, Finance Guard, Email & Backup/Restore', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'telegraph-e2e-'));
  const dataDir = path.join(tmpRoot, 'data');
  const mediaRoot = path.join(tmpRoot, 'media');
  const backupRoot = path.join(tmpRoot, 'backups');
  fs.mkdirSync(mediaRoot, { recursive: true });

  const { server } = createPlatformApp({ dataDir });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Clean production bootstrap check (zero fake operational records)
    const bs = await apiReq(base, 'GET', '/api/bootstrap/status');
    assert.equal(bs.status, 200);
    assert.equal(bs.json.bootstrapped, false);

    const initAdmin = await apiReq(base, 'POST', '/api/bootstrap/init-admin', undefined, {
      email: 'walid@telegraph.local',
      password: 'WalidStrongPassword!2026',
      enableMfa: true,
    });
    assert.equal(initAdmin.status, 201);
    const walidToken = initAdmin.json.token as string;
    assert.ok(walidToken);
    assert.ok(initAdmin.json.mfaSetupSecret);

    // Configure approved media root
    const setRes = await apiReq(base, 'PATCH', '/api/settings', walidToken, { approvedMediaRoot: mediaRoot });
    assert.equal(setRes.status, 200);

    // Helper to invite & activate existing pre-registered user
    async function activateUser(userId: string, email: string, password: string): Promise<string> {
      const inv = await apiReq(base, 'POST', `/api/users/${userId}/invite`, walidToken, { email });
      assert.equal(inv.status, 200);
      const acc = await apiReq(base, 'POST', '/api/auth/accept-invite', undefined, {
        token: inv.json.inviteToken,
        password,
      });
      assert.equal(acc.status, 200);
      return acc.json.token as string;
    }

    const foudaToken = await activateUser('usr_fouda', 'fouda@telegraph.local', 'FoudaPass!2026');
    const shalabyToken = await activateUser('usr_shalaby', 'shalaby@telegraph.local', 'ShalabyPass!2026');
    const mosallamToken = await activateUser('usr_mosallam', 'mosallam@telegraph.local', 'MosallamPass!2026');
    const sherifToken = await activateUser('usr_sherif', 'sherif@telegraph.local', 'SherifPass!2026');
    const ahmedToken = await activateUser('usr_ahmed', 'ahmed@telegraph.local', 'AhmedPass!2026');
    const abdullahToken = await activateUser('usr_abdullah', 'abdullah@mawthoq.local', 'AbdullahPass!2026');

    // Create authorized Mawthoq approver/issuer/admin via Settings (never invented in prod DB)
    const createMaw = await apiReq(base, 'POST', '/api/users', walidToken, {
      organization: 'mawthoq',
      fullNameAr: 'مخول موثق للاعتماد',
      fullNameEn: 'MUWTHAQ Authorized Approver',
      jobTitleAr: 'مسؤول الاعتماد والإنتاج',
      jobTitleEn: 'Approvals & Production Lead',
      email: 'approver@mawthoq.local',
      roles: [
        'mawthoq_admin',
        'mawthoq_idea_selector',
        'mawthoq_script_reviewer',
        'mawthoq_script_approver',
        'mawthoq_order_issuer',
        'mawthoq_video_reviewer',
        'mawthoq_video_approver',
        'mawthoq_report_approver',
        'mawthoq_publisher',
      ],
    });
    assert.equal(createMaw.status, 201);
    const mawApproverId = createMaw.json.user.id as string;
    const mawAcc = await apiReq(base, 'POST', '/api/auth/accept-invite', undefined, {
      token: createMaw.json.inviteToken,
      password: 'MawthoqPass!2026',
    });
    assert.equal(mawAcc.status, 200);
    const mawToken = mawAcc.json.token as string;

    // 2. Mawthoq CANNOT manage Telegraph accounts (403)
    const illegalManage = await apiReq(base, 'PATCH', '/api/users/usr_fouda', mawToken, { accountStatus: 'suspended' });
    assert.equal(illegalManage.status, 403);

    // 3. Ideas batch -> Fouda -> Abdullah blocked (403) -> Mawthoq selects 2 ideas -> spawns 2 unique scripts
    const ideasRes = await apiReq(base, 'POST', '/api/ideas', shalabyToken, {
      items: [
        { titleAr: 'فكرة استثمار عقاري', titleEn: 'Real Estate Investment Idea', description: 'تفاصيل الفكرة 1' },
        { titleAr: 'فكرة التجارة الرقمية', titleEn: 'Digital Trade Idea', description: 'تفاصيل الفكرة 2' },
      ],
    });
    assert.equal(ideasRes.status, 201);
    const [idea1, idea2] = ideasRes.json.ideas;

    await apiReq(base, 'POST', `/api/ideas/${idea1.id}/fouda-review`, foudaToken, { decision: 'send_to_mawthoq' });
    await apiReq(base, 'POST', `/api/ideas/${idea2.id}/fouda-review`, foudaToken, { decision: 'send_to_mawthoq' });

    // Abdullah is coordinator only -> BLOCKED from selecting ideas!
    const abdullahSelect = await apiReq(base, 'POST', '/api/ideas/mawthoq-decide', abdullahToken, {
      ideaIds: [idea1.id],
      decision: 'selected',
    });
    assert.equal(abdullahSelect.status, 403);

    // Authorized Mawthoq approver selects both ideas -> spawns 2 unique scripts; re-selecting does NOT duplicate!
    const selRes = await apiReq(base, 'POST', '/api/ideas/mawthoq-decide', mawToken, {
      ideaIds: [idea1.id, idea2.id],
      decision: 'selected',
    });
    assert.equal(selRes.status, 200);
    assert.equal(selRes.json.createdScripts.length, 2);
    const script1 = selRes.json.createdScripts[0];

    const selDup = await apiReq(base, 'POST', '/api/ideas/mawthoq-decide', mawToken, {
      ideaIds: [idea1.id],
      decision: 'selected',
    });
    assert.equal(selDup.json.createdScripts.length, 0);

    // 4. Script editor -> Shalaby -> Fouda official deliver -> Mawthoq revision -> Fouda re-deliver (still counts ONCE!) -> Approve
    await apiReq(base, 'PATCH', `/api/scripts/${script1.id}/content`, shalabyToken, {
      content: 'المشهد الأول: افتتاحية قوية عن الاستثمار العقاري في الإمارات.',
      expectedVersion: 1,
    });
    await apiReq(base, 'POST', `/api/scripts/${script1.id}/submit-fouda`, shalabyToken);
    const del1 = await apiReq(base, 'POST', `/api/scripts/${script1.id}/fouda-action`, foudaToken, {
      action: 'deliver_official',
    });
    assert.equal(del1.status, 200);
    const firstDeliveryTs = del1.json.script.firstDeliveredAt;
    assert.ok(firstDeliveryTs);

    // Abdullah CANNOT approve script (403)
    const abdApproveScript = await apiReq(base, 'POST', `/api/scripts/${script1.id}/mawthoq-action`, abdullahToken, {
      action: 'approve',
    });
    assert.equal(abdApproveScript.status, 403);

    // Mawthoq requests revision -> Fouda re-delivers -> firstDeliveredAt unchanged (no duplicate KPI!)
    await apiReq(base, 'POST', `/api/scripts/${script1.id}/mawthoq-action`, mawToken, {
      action: 'request_revision',
      note: 'أضف ختامًا أقوى',
    });
    const del2 = await apiReq(base, 'POST', `/api/scripts/${script1.id}/fouda-action`, foudaToken, {
      action: 'deliver_official',
      content: 'المشهد الأول المعدل + ختام قوي.',
    });
    assert.equal(del2.json.script.firstDeliveredAt, firstDeliveryTs);

    const appScript = await apiReq(base, 'POST', `/api/scripts/${script1.id}/mawthoq-action`, mawToken, {
      action: 'approve',
    });
    assert.equal(appScript.status, 200);
    assert.equal(appScript.json.script.status, 'approved');

    // Direct external script path (bypasses Fouda KPI)
    const extScript = await apiReq(base, 'POST', '/api/scripts/external', mawToken, {
      titleAr: 'إسكربت جاهز من موثق',
      titleEn: 'MUWTHAQ Ready Script',
      content: 'نص جاهز',
    });
    assert.equal(extScript.status, 201);

    // 5. Production Order -> Folder Creation -> Prep -> Recommendation -> Assign & Reassign -> Edit -> Review -> Upload != Delivered -> Official Delivery
    const ordRes = await apiReq(base, 'POST', '/api/orders', mawToken, {
      scriptId: script1.id,
      materialType: 'video_ar',
      language: 'ar',
      priority: 'high',
      clientDueDate: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      externalLinks: [{ label: 'MUWTHAQ Drive', url: 'https://drive.google.com/drive/folders/abc123' }],
    });
    assert.equal(ordRes.status, 201);
    const order = ordRes.json.order;

    // Safe folder helper creates 01-Script..08-Revisions under approved root
    const fldRes = await apiReq(base, 'POST', `/api/orders/${order.id}/create-folders`, mosallamToken, {});
    assert.equal(fldRes.status, 200);
    assert.equal(fldRes.json.mode, 'created_on_disk');
    assert.ok(fs.existsSync(path.join(fldRes.json.folderPath, '01-Script')));
    assert.ok(fs.existsSync(path.join(fldRes.json.folderPath, '08-Revisions')));

    await apiReq(base, 'POST', `/api/orders/${order.id}/prep`, mosallamToken, { action: 'receive' });
    await apiReq(base, 'POST', `/api/orders/${order.id}/prep`, mosallamToken, { action: 'start' });
    await apiReq(base, 'POST', `/api/orders/${order.id}/prep`, mosallamToken, { action: 'ready' });

    const rec = await apiReq(base, 'GET', `/api/orders/${order.id}/recommend-editor`, mosallamToken);
    assert.equal(rec.status, 200);
    assert.equal(rec.json.candidates.length, 2);

    // Mosallam assigns Sherif, then Fouda reassigns to Ahmed with reason
    await apiReq(base, 'POST', `/api/orders/${order.id}/assign-editor`, mosallamToken, { editorId: 'usr_sherif' });
    const reassignRes = await apiReq(base, 'POST', `/api/orders/${order.id}/assign-editor`, foudaToken, {
      editorId: 'usr_ahmed',
      reason: 'توازن جدول المونتاج العاجل',
    });
    assert.equal(reassignRes.status, 200);

    // Sherif is now blocked from editing Ahmed's assigned order
    const sherifBlocked = await apiReq(base, 'POST', `/api/orders/${order.id}/editing`, sherifToken, { action: 'start' });
    assert.equal(sherifBlocked.status, 403);

    // Ahmed completes editing & submits to Mosallam
    await apiReq(base, 'POST', `/api/orders/${order.id}/editing`, ahmedToken, { action: 'receive' });
    await apiReq(base, 'POST', `/api/orders/${order.id}/editing`, ahmedToken, {
      action: 'accept_eta',
      startNow: true,
      expectedFinish: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    });
    await apiReq(base, 'POST', `/api/orders/${order.id}/editing`, ahmedToken, {
      action: 'finish_submit_mosallam',
      durationSec: 133,
    });
    await apiReq(base, 'POST', `/api/orders/${order.id}/internal-review`, mosallamToken, {
      decision: 'approve_for_upload',
      note: 'مطابق للإسكربت',
    });

    // Ahmed uploads to Drive -> NOT Delivered yet! KPI count must still be 0!
    await apiReq(base, 'POST', `/api/orders/${order.id}/drive-upload`, ahmedToken, {
      driveLink: 'https://drive.google.com/file/d/final_v1/view',
    });
    const monthKey = new Date().toISOString().slice(0, 7);
    const kpiBeforeDelivery = await apiReq(base, 'GET', `/api/kpi/summary?monthKey=${monthKey}`, walidToken);
    assert.equal(kpiBeforeDelivery.json.video.actualPeriodAchieved, 0);
    assert.equal(kpiBeforeDelivery.json.script.actualPeriodAchieved, 1); // Only script1, NOT extScript!

    // Mosallam executes Official Delivery -> KPI count becomes 1!
    const offDel = await apiReq(base, 'POST', `/api/orders/${order.id}/official-deliver`, mosallamToken, {
      verifiedLinkConfirmed: true,
    });
    assert.equal(offDel.status, 200);
    const kpiAfterDelivery = await apiReq(base, 'GET', `/api/kpi/summary?monthKey=${monthKey}`, walidToken);
    assert.equal(kpiAfterDelivery.json.video.actualPeriodAchieved, 1);

    // 6. Multi-stage Mawthoq review: stage skip blocked, revision -> multi-item split -> V2 -> old version blocked!
    const stagesRes = await apiReq(base, 'POST', `/api/orders/${order.id}/review-stages`, mawToken, {
      stages: [
        { titleAr: 'مراجعة أولى', titleEn: 'Stage 1', reviewerUserId: mawApproverId },
        { titleAr: 'اعتماد نهائي', titleEn: 'Final Approval', reviewerUserId: mawApproverId },
      ],
    });
    assert.equal(stagesRes.status, 200);
    const [st1, st2] = stagesRes.json.order.reviewStages;
    // Try skipping stage 1 -> blocked!
    const skipStage = await apiReq(base, 'POST', `/api/orders/${order.id}/review-decision`, mawToken, {
      stageId: st2.id,
      decision: 'approved',
      videoVersion: 1,
    });
    assert.equal(skipStage.status, 400);

    // Request revision at stage 1 -> Mosallam splits notes
    await apiReq(base, 'POST', `/api/orders/${order.id}/review-decision`, mawToken, {
      stageId: st1.id,
      decision: 'revision_requested',
      videoVersion: 1,
      timecode: '00:42',
      notes: 'تعديل لون النص وإضافة شعار',
    });
    const splitRes = await apiReq(base, 'POST', `/api/orders/${order.id}/revision-notes`, mosallamToken, {
      notes: [
        { category: 'technical_editor', timecode: '00:42', reason: 'تعديل لون النص' },
        { category: 'raw_mosallam', timecode: '00:55', reason: 'استبدال شعار بدقة أعلى' },
      ],
    });
    assert.equal(splitRes.status, 201);
    assert.equal(splitRes.json.revisionNotes.length, 2);

    // Ahmed delivers V2 -> try approving old V1 -> blocked! KPI stays 1 (no duplicate!)
    await apiReq(base, 'POST', `/api/orders/${order.id}/editing`, ahmedToken, { action: 'finish_submit_mosallam', durationSec: 135 });
    await apiReq(base, 'POST', `/api/orders/${order.id}/drive-upload`, ahmedToken, { driveLink: 'https://drive.google.com/file/d/final_v2/view' });
    await apiReq(base, 'POST', `/api/orders/${order.id}/official-deliver`, mosallamToken, { verifiedLinkConfirmed: true });
    const oldVerBlock = await apiReq(base, 'POST', `/api/orders/${order.id}/review-decision`, mawToken, {
      stageId: st1.id,
      decision: 'approved',
      videoVersion: 1,
    });
    assert.equal(oldVerBlock.status, 400);

    const kpiAfterV2 = await apiReq(base, 'GET', `/api/kpi/summary?monthKey=${monthKey}`, walidToken);
    assert.equal(kpiAfterV2.json.video.actualPeriodAchieved, 1);

    // 7. Extra Production strict sequential order: Fouda -> Walid -> Mawthoq
    const exCreate = await apiReq(base, 'POST', '/api/extra-production', foudaToken, {
      originalOrderId: order.id,
      changeDescription: 'إعادة إنتاج جوهرية بمونتاج كامل جديد (2:13 -> 6:27)',
      originalDurationSec: 133,
      newDurationSec: 387,
      reason: 'طلب نسخة مطولة مختلفة جذريًا',
    });
    assert.equal(exCreate.status, 201);
    const exId = exCreate.json.extraProductionRequest.id;
    // Walid CANNOT approve before Fouda!
    assert.equal((await apiReq(base, 'POST', `/api/extra-production/${exId}/decide`, walidToken, { decision: 'approved' })).status, 403);
    assert.equal((await apiReq(base, 'POST', `/api/extra-production/${exId}/decide`, foudaToken, { decision: 'approved' })).status, 200);
    assert.equal((await apiReq(base, 'POST', `/api/extra-production/${exId}/decide`, walidToken, { decision: 'approved' })).status, 200);
    assert.equal((await apiReq(base, 'POST', `/api/extra-production/${exId}/decide`, mawToken, { decision: 'approved' })).status, 200);

    // 8. Exceptional Work during leave: strict sequential Fouda -> Walid
    const exwRes = await apiReq(base, 'POST', '/api/exceptional-work', mawToken, {
      requestedForDate: '2027-01-04',
      reason: 'تغطية عاجلة يوم إجازة',
    });
    const exwId = exwRes.json.exceptionalRequest.id;
    assert.equal((await apiReq(base, 'POST', `/api/exceptional-work/${exwId}/decide`, walidToken, { decision: 'approved' })).status, 403);
    assert.equal((await apiReq(base, 'POST', `/api/exceptional-work/${exwId}/decide`, foudaToken, { decision: 'approved' })).status, 200);
    assert.equal((await apiReq(base, 'POST', `/api/exceptional-work/${exwId}/decide`, walidToken, { decision: 'approved' })).status, 200);

    // 9. Strict Isolation & Chat Leak Guard Checks
    const mawWorkspace = await apiReq(base, 'GET', '/api/workspace', mawToken);
    const rawMawJson = JSON.stringify(mawWorkspace.json);
    assert.equal(rawMawJson.includes('usr_shalaby'), false);
    assert.equal(rawMawJson.includes('عبد الرحمن شلبي'), false);
    assert.equal(rawMawJson.includes(mediaRoot), false);
    assert.equal(mawWorkspace.json.canViewFinance, false);
    // Mawthoq blocked from internal channel
    assert.equal(
      (await apiReq(base, 'POST', '/api/chat/channels/ch_internal_telegraph/messages', mawToken, { body: 'spy' })).status,
      403,
    );
    // Internal attachment blocked from shared channel
    assert.equal(
      (await apiReq(base, 'POST', '/api/chat/channels/ch_shared_project/messages', foudaToken, {
        body: 'leak test',
        attachments: [{ id: 'a1', kind: 'file', name: 'secret.pdf', url: 'https://example.com', internalOnly: true }],
      })).status,
      400,
    );

    // 10. Targets, Closing, Anti-Duplicate, Real Exports (XLSX, DOCX, PDF) & Private Finance + Delegation + Email Guard
    assert.equal(
      (await apiReq(base, 'POST', '/api/targets', walidToken, {
        reportType: 'video_telegraph',
        monthKey,
        monthlyTarget: 20,
        reason: 'Contractual target',
      })).status,
      200,
    );

    // Configure private finance contract for video_telegraph
    assert.equal(
      (await apiReq(base, 'POST', '/api/finance/contracts', walidToken, {
        contractKey: 'video_telegraph',
        currency: 'AED',
        monthlyAmountMinor: 3000000,
        invoicePrefix: 'TG-INV',
        senderDetails: 'Telegraph Egypt LLC',
        recipientDetails: 'MUWTHAQ UAE',
      })).status,
      200,
    );

    // Fouda blocked from Finance by default (403)
    assert.equal((await apiReq(base, 'GET', '/api/finance/summary', foudaToken)).status, 403);

    // Close report -> auto-drafts invoice once -> trying to include same order again in supplementary report is BLOCKED!
    const closeRes = await apiReq(base, 'POST', '/api/reports/close', walidToken, {
      reportType: 'video_telegraph',
      monthKey,
      decisions: [{ sourceEntityId: order.id, decision: 'included' }],
    });
    assert.equal(closeRes.status, 201);
    const reportId = closeRes.json.report.id as string;
    const invoiceId = closeRes.json.autoDraftedInvoice.id as string;
    assert.ok(invoiceId);

    const dupClose = await apiReq(base, 'POST', '/api/reports/close', walidToken, {
      reportType: 'video_telegraph',
      monthKey,
      isSupplementary: true,
      decisions: [{ sourceEntityId: order.id, decision: 'supplementary' }],
    });
    assert.equal(dupClose.status, 400);

    // Real XLSX, DOCX, PDF exports verify authentic magic headers!
    const xlsxRes = await apiReq(base, 'GET', `/api/exports/kpi/${reportId}/xlsx`, walidToken);
    assert.equal(xlsxRes.status, 200);
    assert.equal(xlsxRes.buffer.subarray(0, 2).toString('utf8'), 'PK');

    const docxRes = await apiReq(base, 'GET', `/api/exports/kpi/${reportId}/docx`, walidToken);
    assert.equal(docxRes.status, 200);
    assert.equal(docxRes.buffer.subarray(0, 2).toString('utf8'), 'PK');

    const pdfRes = await apiReq(base, 'GET', `/api/exports/kpi/${reportId}/pdf`, walidToken);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.buffer.subarray(0, 4).toString('utf8'), '%PDF');

    // Invoice send blocked BEFORE approval (403)
    assert.equal(
      (await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/send`, walidToken, {
        toAddresses: ['finance@mawthoq.local'],
      })).status,
      403,
    );

    // Approve invoice -> edit amount -> approval INVALIDATED -> send blocked again (403)!
    await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/approve`, walidToken);
    const editRes = await apiReq(base, 'PATCH', `/api/finance/invoices/${invoiceId}`, walidToken, {
      amountMinor: 3100000,
    });
    assert.equal(editRes.json.approvalInvalidated, true);
    assert.equal(
      (await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/send`, walidToken, {
        toAddresses: ['finance@mawthoq.local'],
      })).status,
      403,
    );

    // Re-approve -> try sending with unconfigured SMTP -> fails honestly (422) without fake success!
    await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/approve`, walidToken);
    const noSmtpRes = await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/send`, walidToken, {
      toAddresses: ['finance@mawthoq.local'],
    });
    assert.equal(noSmtpRes.status, 422);
    assert.equal(noSmtpRes.json.sent, false);

    // Configure local test SMTP sink -> prepare claim bundle (never auto-sends) -> send succeeds cleanly!
    const accRes = await apiReq(base, 'POST', '/api/email/accounts', walidToken, {
      label: 'Local Test Sink',
      fromAddress: 'billing@telegraph.local',
      enabled: true,
      useLocalTestSink: true,
    });
    const prepBundle = await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/prepare-claim`, walidToken);
    assert.equal(prepBundle.json.autoSent, false);
    const sendOk = await apiReq(base, 'POST', `/api/finance/invoices/${invoiceId}/send`, walidToken, {
      accountId: accRes.json.emailAccount.id,
      toAddresses: ['finance@mawthoq.local'],
    });
    assert.equal(sendOk.status, 200);
    assert.equal(sendOk.json.sent, true);

    // Delegation grant & instant revoke test
    const delGrant = await apiReq(base, 'POST', '/api/finance/delegations', walidToken, {
      granteeUserId: 'usr_fouda',
      permissions: ['view'],
      contractScope: 'video_telegraph',
    });
    assert.equal(delGrant.status, 201);
    assert.equal((await apiReq(base, 'GET', '/api/finance/summary', foudaToken)).status, 200);
    await apiReq(base, 'POST', `/api/finance/delegations/${delGrant.json.delegation.id}/revoke`, walidToken, { reason: 'End delegation' });
    assert.equal((await apiReq(base, 'GET', '/api/finance/summary', foudaToken)).status, 403);

    // 11. Real Backup & Restore Verification
    const bk = await apiReq(base, 'POST', '/api/admin/backup', walidToken, { backupRoot });
    assert.equal(bk.status, 200);
    const rest = await apiReq(base, 'POST', '/api/admin/restore', walidToken, { backupDir: bk.json.backupDir });
    assert.equal(rest.status, 200);
    assert.equal(rest.json.checksum, bk.json.checksum);
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
