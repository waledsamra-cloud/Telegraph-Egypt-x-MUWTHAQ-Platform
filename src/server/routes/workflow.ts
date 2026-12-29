import type { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  canApproveMawthoqScript,
  canIssueProductionOrder,
  canReviewMawthoqScript,
  canSelectMawthoqIdeas,
  hasRole,
  isGmAdmin,
  isMawthoq,
  isTelegraph,
} from '../../domain/rbac.ts';
import { evaluateIncomingRequestTiming } from '../../domain/calendar.ts';
import { recommendEditorForOrder } from '../../domain/kpi.ts';
import type {
  ExtraProductionRequest,
  Idea,
  MaterialType,
  PriorityLevel,
  ProductionOrder,
  PublishingLink,
  PublishingStatus,
  Script,
  UserAccount,
  VideoReviewStage,
  VideoRevisionNote,
} from '../../domain/types.ts';
import { newId, type PlatformStore } from '../store.ts';

export interface RouteContext {
  store: PlatformStore;
  broadcastUpdate: (scope: 'shared' | 'telegraph' | 'finance', event: string, payload?: unknown) => void;
  getActor: (req: Request) => UserAccount;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function registerWorkflowRoutes(router: Router, ctx: RouteContext): void {
  const { store, broadcastUpdate, getActor } = ctx;

  // ==================== IDEAS WORKFLOW (§4.1) ====================
  // Shalaby (or Telegraph PM/GM) creates single or batch ideas
  router.post('/ideas', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'script_writer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'غير مصرح بإنشاء الأفكار لهذا الدور.' });
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
    if (items.length === 0) return res.status(400).json({ error: 'يجب إدخال فكرة واحدة على الأقل.' });

    const created: Idea[] = store.mutate((state) => {
      const batchId = items.length > 1 ? newId('batch') : null;
      const now = new Date().toISOString();
      const out: Idea[] = [];
      for (const raw of items) {
        const titleAr = String(raw?.titleAr ?? '').trim();
        const titleEn = String(raw?.titleEn ?? '').trim();
        if (!titleAr || !titleEn) throw new Error('يجب إدخال العنوان العربي والإنجليزي لكل فكرة.');
        const sources = Array.isArray(raw?.sources)
          ? raw.sources.map((s: unknown) => String(s).trim()).filter(Boolean)
          : [];
        for (const s of sources) {
          if (s.startsWith('http') && !isSafeHttpUrl(s)) throw new Error('رابط مصدر غير صالح.');
        }

        const topicId = newId('top');
        const topicCode = store.nextTopicCode();
        state.topics.unshift({
          id: topicId,
          topicCode,
          projectId: state.calendar.projectId,
          titleAr,
          titleEn,
          createdBy: actor.id,
          createdAt: now,
        });

        const submitToFouda = Boolean(raw?.submitToFouda ?? true);
        const idea: Idea = {
          id: newId('idea'),
          topicId,
          topicCode,
          batchId,
          titleAr,
          titleEn,
          description: String(raw?.description ?? '').trim(),
          sources,
          status: submitToFouda ? 'pending_fouda' : 'draft_shalaby',
          createdByInternal: actor.id,
          foudaNote: null,
          reviewedByFouda: null,
          mawthoqDecisionBy: null,
          mawthoqDecisionReason: null,
          linkedScriptId: null,
          createdAt: now,
          updatedAt: now,
        };
        state.ideas.unshift(idea);
        out.push(idea);
        store.appendAudit({
          actorId: actor.id,
          actorName: actor.fullNameAr,
          actorOrg: actor.organization,
          entityType: 'idea',
          entityId: idea.id,
          action: 'idea_created',
          newState: { topicCode, status: idea.status },
          visibility: 'internal_only',
        });
      }
      const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: foudaIds,
        eventType: 'idea_submitted',
        titleAr: `أفكار جديدة للمراجعة (${out.length})`,
        titleEn: `New ideas pending review (${out.length})`,
        bodyAr: `تمت إضافة ${out.length} فكرة للمراجعة الداخلية.`,
        bodyEn: `${out.length} idea(s) submitted for internal review.`,
        entityType: 'idea',
        entityId: out[0]?.id ?? null,
      });
      return out;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.status(201).json({ ideas: created });
  });

  // Fouda reviews idea: return to Shalaby with notes OR approve & send to Mawthoq
  router.post('/ideas/:id/fouda-review', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'مراجعة الأفكار وإرسالها لموثق متاحة لمدير المشروع (محمد فودة) أو المدير العام فقط.' });
    }
    const decision = String(req.body?.decision ?? '');
    if (!['send_to_mawthoq', 'return_to_shalaby'].includes(decision)) {
      return res.status(400).json({ error: 'قرار غير صالح.' });
    }
    const note = String(req.body?.note ?? '').trim();

    const updated = store.mutate((state) => {
      const idea = state.ideas.find((i) => i.id === req.params.id);
      if (!idea) throw new Error('الفكرة غير موجودة.');
      const oldStatus = idea.status;
      idea.status = decision === 'send_to_mawthoq' ? 'sent_to_mawthoq' : 'returned_to_shalaby';
      idea.foudaNote = note || null;
      idea.reviewedByFouda = actor.id;
      idea.updatedAt = new Date().toISOString();

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'idea',
        entityId: idea.id,
        action: `idea_${decision}`,
        oldState: { status: oldStatus },
        newState: { status: idea.status },
        reason: note || null,
        visibility: decision === 'send_to_mawthoq' ? 'shared' : 'internal_only',
      });

      if (decision === 'send_to_mawthoq') {
        const mawthoqUsers = state.users.filter((u) => u.organization === 'mawthoq' && u.accountStatus === 'active').map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: mawthoqUsers,
          eventType: 'idea_sent_mawthoq',
          titleAr: `فكرة جديدة للاختيار: ${idea.topicCode}`,
          titleEn: `New idea for selection: ${idea.topicCode}`,
          bodyAr: idea.titleAr,
          bodyEn: idea.titleEn,
          entityType: 'idea',
          entityId: idea.id,
        });
      } else {
        store.notifyUsers({
          recipientUserIds: [idea.createdByInternal],
          eventType: 'idea_returned',
          titleAr: `ملاحظات على الفكرة ${idea.topicCode}`,
          titleEn: `Feedback on idea ${idea.topicCode}`,
          bodyAr: note || 'تمت إعادة الفكرة للتعديل.',
          bodyEn: note || 'Idea returned for revision.',
          entityType: 'idea',
          entityId: idea.id,
        });
      }
      return idea;
    });

    broadcastUpdate(decision === 'send_to_mawthoq' ? 'shared' : 'telegraph', 'workspace:updated');
    return res.json({ idea: updated });
  });

  // Mawthoq multi-select / defer / reject ideas (each selected idea spawns 1 unique writing task for Shalaby without duplicates!)
  router.post('/ideas/mawthoq-decide', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canSelectMawthoqIdeas(actor)) {
      return res.status(403).json({ error: 'فقط المخول باختيار الأفكار من موثق يملك هذا الإجراء (عبدالله لا يملك صلاحية الاعتماد تلقائيًا).' });
    }
    const ideaIds: string[] = Array.isArray(req.body?.ideaIds) ? req.body.ideaIds.map(String) : [];
    const decision = String(req.body?.decision ?? '');
    const reason = String(req.body?.reason ?? '').trim();
    if (ideaIds.length === 0 || !['selected', 'deferred', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'بيانات القرار غير مكتملة.' });
    }
    if (decision === 'rejected' && !reason) {
      return res.status(400).json({ error: 'يجب ذكر سبب الرفض.' });
    }

    const result = store.mutate((state) => {
      const now = new Date().toISOString();
      const shalaby = state.users.find((u) => u.roles.includes('script_writer'));
      const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
      const createdScripts: Script[] = [];
      const updatedIdeas: Idea[] = [];

      for (const id of Array.from(new Set(ideaIds))) {
        const idea = state.ideas.find((i) => i.id === id);
        if (!idea) continue;
        const oldStatus = idea.status;
        idea.status = decision as Idea['status'];
        idea.mawthoqDecisionBy = actor.id;
        idea.mawthoqDecisionReason = reason || null;
        idea.updatedAt = now;
        updatedIdeas.push(idea);

        // Spawn 1 unique writing task for Shalaby on selection (STRICT anti-duplicate guard)
        if (decision === 'selected') {
          const existingScript = state.scripts.find((s) => s.ideaId === idea.id);
          if (!existingScript) {
            const script: Script = {
              id: newId('scr'),
              topicId: idea.topicId,
              topicCode: idea.topicCode,
              ideaId: idea.id,
              titleAr: idea.titleAr,
              titleEn: idea.titleEn,
              sourceType: 'telegraph_internal',
              officialOwnerDisplay: 'Mohamed Fouda',
              actualWriterInternal: shalaby?.id ?? idea.createdByInternal,
              status: 'draft_shalaby',
              currentVersion: 1,
              versions: [
                {
                  id: newId('sv'),
                  versionNumber: 1,
                  content: '',
                  editedBy: shalaby?.id ?? idea.createdByInternal,
                  editedByDisplay: shalaby?.fullNameAr ?? 'عبد الرحمن شلبي',
                  visibility: 'internal_only',
                  changeSummary: 'إنشاء مهمة كتابة تلقائيًا من الفكرة المختارة',
                  createdAt: now,
                },
              ],
              comments: [],
              mawthoqReviewerId: null,
              mawthoqApproverId: null,
              writtenAt: null,
              firstDeliveredAt: null,
              approvedAt: null,
              finalRejectedAt: null,
              lockedVersion: null,
              externalLink: null,
              publishingStatus: 'pending',
              publishingLinks: [],
              createdAt: now,
              updatedAt: now,
            };
            state.scripts.unshift(script);
            idea.linkedScriptId = script.id;
            createdScripts.push(script);
          }
        }

        store.appendAudit({
          actorId: actor.id,
          actorName: actor.fullNameAr,
          actorOrg: actor.organization,
          entityType: 'idea',
          entityId: idea.id,
          action: `mawthoq_idea_${decision}`,
          oldState: { status: oldStatus },
          newState: { status: idea.status, linkedScriptId: idea.linkedScriptId },
          reason: reason || null,
          visibility: 'shared',
        });
      }

      if (decision === 'selected' && createdScripts.length > 0) {
        const recipients = [...foudaIds, ...(shalaby ? [shalaby.id] : [])];
        store.notifyUsers({
          recipientUserIds: recipients,
          eventType: 'idea_selected',
          titleAr: `اختارت موثق ${createdScripts.length} فكرة للكتابة`,
          titleEn: `MUWTHAQ selected ${createdScripts.length} idea(s) for scripting`,
          bodyAr: 'تم إنشاء مهام كتابة مستقلة دون تكرار.',
          bodyEn: 'Unique script writing tasks have been created.',
          entityType: 'script',
          entityId: createdScripts[0].id,
        });
      }

      return { updatedIdeas, createdScripts };
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json(result);
  });

  // ==================== SCRIPTS WORKFLOW (§4.2 - §4.4) ====================
  // Alternative path: Mawthoq sends a ready external script (bypasses Telegraph writing & Fouda KPI!)
  router.post('/scripts/external', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isMawthoq(actor)) {
      return res.status(403).json({ error: 'إرسال إسكربت جاهز خارجي متاح لموثق فقط.' });
    }
    const titleAr = String(req.body?.titleAr ?? '').trim();
    const titleEn = String(req.body?.titleEn ?? '').trim();
    const content = String(req.body?.content ?? '').trim();
    const externalLink = req.body?.externalLink ? String(req.body.externalLink).trim() : null;
    if (!titleAr || !titleEn) return res.status(400).json({ error: 'يجب إدخال العنوان العربي والإنجليزي.' });
    if (externalLink && !isSafeHttpUrl(externalLink)) return res.status(400).json({ error: 'رابط غير صالح.' });

    const script = store.mutate((state) => {
      const now = new Date().toISOString();
      const topicId = newId('top');
      const topicCode = store.nextTopicCode();
      state.topics.unshift({
        id: topicId,
        topicCode,
        projectId: state.calendar.projectId,
        titleAr,
        titleEn,
        createdBy: actor.id,
        createdAt: now,
      });

      const sc: Script = {
        id: newId('scr'),
        topicId,
        topicCode,
        ideaId: null,
        titleAr,
        titleEn,
        sourceType: 'mawthoq_external',
        officialOwnerDisplay: `MUWTHAQ External (${actor.fullNameEn})`,
        actualWriterInternal: null,
        status: 'approved',
        currentVersion: 1,
        versions: [
          {
            id: newId('sv'),
            versionNumber: 1,
            content,
            editedBy: actor.id,
            editedByDisplay: actor.fullNameEn,
            visibility: 'shared_official',
            changeSummary: 'Ready external script from MUWTHAQ',
            createdAt: now,
          },
        ],
        comments: [],
        mawthoqReviewerId: actor.id,
        mawthoqApproverId: actor.id,
        writtenAt: null,
        firstDeliveredAt: null, // Excluded from Fouda KPI
        approvedAt: now,
        finalRejectedAt: null,
        lockedVersion: 1,
        externalLink,
        publishingStatus: 'pending',
        publishingLinks: [],
        createdAt: now,
        updatedAt: now,
      };
      state.scripts.unshift(sc);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'script',
        entityId: sc.id,
        action: 'external_script_created',
        newState: { topicCode, sourceType: sc.sourceType },
        visibility: 'shared',
      });
      return sc;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ script });
  });

  // Save/autosave script content with versioning + optimistic conflict guard
  router.patch('/scripts/:id/content', (req: Request, res: Response) => {
    const actor = getActor(req);
    const content = String(req.body?.content ?? '');
    const changeSummary = String(req.body?.changeSummary ?? '').trim() || 'تحديث نص الإسكربت';
    const expectedVersion = typeof req.body?.expectedVersion === 'number' ? req.body.expectedVersion : null;
    const createNewVersion = Boolean(req.body?.createNewVersion ?? true);

    const updated = store.mutate((state) => {
      const sc = state.scripts.find((s) => s.id === req.params.id);
      if (!sc) throw new Error('الإسكربت غير موجود.');

      // Access check
      if (isMawthoq(actor)) {
        if (!canReviewMawthoqScript(actor, sc.mawthoqReviewerId, sc.mawthoqApproverId)) {
          throw new Error('FORBIDDEN: ليس لديك صلاحية تعديل هذا الإسكربت من جهة موثق.');
        }
      } else if (!hasRole(actor, 'script_writer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor)) {
        throw new Error('FORBIDDEN: ليس لديك صلاحية تحرير الإسكربت.');
      }

      if (expectedVersion !== null && expectedVersion !== sc.currentVersion) {
        throw new Error(`CONFLICT: تم تعديل الإسكربت إلى الإصدار v${sc.currentVersion}. يرجى التحديث قبل الحفظ.`);
      }

      const now = new Date().toISOString();
      const visibility: 'internal_only' | 'shared_official' = isMawthoq(actor)
        ? 'shared_official'
        : sc.firstDeliveredAt && hasRole(actor, 'project_manager')
          ? 'shared_official'
          : 'internal_only';

      if (createNewVersion || sc.versions.length === 0) {
        const nextVer = sc.currentVersion + 1;
        sc.currentVersion = nextVer;
        sc.versions.push({
          id: newId('sv'),
          versionNumber: nextVer,
          content,
          editedBy: actor.id,
          editedByDisplay:
            visibility === 'shared_official' && isTelegraph(actor) ? 'Mohamed Fouda' : actor.fullNameAr,
          visibility,
          changeSummary,
          createdAt: now,
        });
      } else {
        const latest = sc.versions[sc.versions.length - 1];
        latest.content = content;
        latest.createdAt = now;
      }

      if (!sc.writtenAt && isTelegraph(actor) && content.trim().length > 0) {
        sc.writtenAt = now;
      }
      sc.updatedAt = now;

      // If Mawthoq edits text directly, preserve original version & notify Fouda (§4.3)
      if (isMawthoq(actor)) {
        const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: foudaIds,
          eventType: 'script_direct_edit_mawthoq',
          titleAr: `تعديل مباشر من موثق على ${sc.topicCode}`,
          titleEn: `Direct MUWTHAQ edit on ${sc.topicCode}`,
          bodyAr: `تم حفظ إصدار جديد v${sc.currentVersion} مع حفظ الأصل.`,
          bodyEn: `Saved new version v${sc.currentVersion} preserving previous version.`,
          entityType: 'script',
          entityId: sc.id,
        });
      }

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'script',
        entityId: sc.id,
        action: 'script_content_saved',
        newState: { version: sc.currentVersion, visibility },
        reason: changeSummary,
        visibility: visibility === 'shared_official' ? 'shared' : 'internal_only',
      });
      return sc;
    });

    broadcastUpdate(isMawthoq(actor) ? 'shared' : 'telegraph', 'workspace:updated');
    return res.json({ script: updated });
  });

  // Inline text-range comments on script
  router.post('/scripts/:id/comments', (req: Request, res: Response) => {
    const actor = getActor(req);
    const body = String(req.body?.body ?? '').trim();
    if (!body) return res.status(400).json({ error: 'نص التعليق مطلوب.' });

    const updated = store.mutate((state) => {
      const sc = state.scripts.find((s) => s.id === req.params.id);
      if (!sc) throw new Error('الإسكربت غير موجود.');
      if (isMawthoq(actor) && !canReviewMawthoqScript(actor, sc.mawthoqReviewerId, sc.mawthoqApproverId)) {
        throw new Error('FORBIDDEN: ليس لديك صلاحية التعليق على هذا الإسكربت.');
      }
      const visibility: 'internal_only' | 'shared_official' = isMawthoq(actor)
        ? 'shared_official'
        : req.body?.visibility === 'shared_official' && (hasRole(actor, 'project_manager') || isGmAdmin(actor))
          ? 'shared_official'
          : 'internal_only';
      const comment = {
        id: newId('cmt'),
        versionNumber: Number(req.body?.versionNumber ?? sc.currentVersion),
        startOffset: Number(req.body?.startOffset ?? 0),
        endOffset: Number(req.body?.endOffset ?? 0),
        quotedText: String(req.body?.quotedText ?? '').slice(0, 300),
        body,
        authorId: actor.id,
        authorDisplay: visibility === 'shared_official' && isTelegraph(actor) ? 'Mohamed Fouda' : actor.fullNameAr,
        visibility,
        resolved: false,
        replies: [],
        createdAt: new Date().toISOString(),
      };
      sc.comments.push(comment);
      sc.updatedAt = comment.createdAt;
      return comment;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ comment: updated });
  });

  router.post('/scripts/:id/comments/:cid/reply', (req: Request, res: Response) => {
    const actor = getActor(req);
    const body = String(req.body?.body ?? '').trim();
    if (!body) return res.status(400).json({ error: 'نص الرد مطلوب.' });
    const reply = store.mutate((state) => {
      const sc = state.scripts.find((s) => s.id === req.params.id);
      const cmt = sc?.comments.find((c) => c.id === req.params.cid);
      if (!sc || !cmt) throw new Error('التعليق غير موجود.');
      if (isMawthoq(actor) && cmt.visibility === 'internal_only') {
        throw new Error('FORBIDDEN: تعليق داخلي معزول.');
      }
      const r = {
        id: newId('rep'),
        authorId: actor.id,
        authorDisplay: cmt.visibility === 'shared_official' && isTelegraph(actor) ? 'Mohamed Fouda' : actor.fullNameAr,
        body,
        createdAt: new Date().toISOString(),
      };
      cmt.replies.push(r);
      return r;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ reply });
  });

  router.patch('/scripts/:id/comments/:cid/resolve', (req: Request, res: Response) => {
    const actor = getActor(req);
    const resolved = Boolean(req.body?.resolved ?? true);
    const cmt = store.mutate((state) => {
      const sc = state.scripts.find((s) => s.id === req.params.id);
      const found = sc?.comments.find((c) => c.id === req.params.cid);
      if (!found) throw new Error('التعليق غير موجود.');
      if (isMawthoq(actor) && found.visibility === 'internal_only') throw new Error('FORBIDDEN');
      found.resolved = resolved;
      return found;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ comment: cmt });
  });

  // Shalaby sends draft script to Fouda for internal review
  router.post('/scripts/:id/submit-fouda', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'إجراء داخلي لتليجراف فقط.' });
    const sc = store.mutate((state) => {
      const found = state.scripts.find((s) => s.id === req.params.id);
      if (!found) throw new Error('الإسكربت غير موجود.');
      const oldStatus = found.status;
      found.status = 'internal_review_fouda';
      if (!found.writtenAt) found.writtenAt = new Date().toISOString();
      found.updatedAt = new Date().toISOString();
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'script',
        entityId: found.id,
        action: 'script_submitted_to_fouda',
        oldState: { status: oldStatus },
        newState: { status: found.status },
        visibility: 'internal_only',
      });
      const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: foudaIds,
        eventType: 'script_internal_review',
        titleAr: `إسكربت جاهز للمراجعة الداخلية: ${found.topicCode}`,
        titleEn: `Script ready for internal review: ${found.topicCode}`,
        bodyAr: found.titleAr,
        bodyEn: found.titleEn,
        entityType: 'script',
        entityId: found.id,
      });
      return found;
    });
    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ script: sc });
  });

  // Fouda approves & officially delivers to Mawthoq (records firstDeliveredAt ONCE), minor edits & delivers, or returns to Shalaby
  router.post('/scripts/:id/fouda-action', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'فقط محمد فودة أو المدير العام يملك اعتماد وإرسال الإسكربت رسميًا لموثق.' });
    }
    const action = String(req.body?.action ?? '');
    if (!['deliver_official', 'return_to_shalaby'].includes(action)) {
      return res.status(400).json({ error: 'إجراء غير صالح.' });
    }
    const note = String(req.body?.note ?? '').trim();
    const updatedContent = typeof req.body?.content === 'string' ? req.body.content : null;

    const sc = store.mutate((state) => {
      const found = state.scripts.find((s) => s.id === req.params.id);
      if (!found) throw new Error('الإسكربت غير موجود.');
      const now = new Date().toISOString();
      const oldStatus = found.status;

      if (action === 'return_to_shalaby') {
        found.status = 'returned_to_shalaby';
        found.updatedAt = now;
        store.appendAudit({
          actorId: actor.id,
          actorName: actor.fullNameAr,
          actorOrg: actor.organization,
          entityType: 'script',
          entityId: found.id,
          action: 'script_returned_to_shalaby',
          oldState: { status: oldStatus },
          newState: { status: found.status },
          reason: note || null,
          visibility: 'internal_only',
        });
        if (found.actualWriterInternal) {
          store.notifyUsers({
            recipientUserIds: [found.actualWriterInternal],
            eventType: 'script_returned',
            titleAr: `مطلوب تعديل داخلي على ${found.topicCode}`,
            titleEn: `Internal revision requested on ${found.topicCode}`,
            bodyAr: note || 'تمت إعادة الإسكربت للتعديل.',
            bodyEn: note || 'Script returned for internal revision.',
            entityType: 'script',
            entityId: found.id,
          });
        }
        return found;
      }

      // Official Delivery to Mawthoq — creates clean shared_official snapshot attributed to Mohamed Fouda
      const latestText =
        updatedContent !== null
          ? updatedContent
          : found.versions[found.versions.length - 1]?.content ?? '';
      const nextVer = found.currentVersion + 1;
      found.currentVersion = nextVer;
      found.versions.push({
        id: newId('sv'),
        versionNumber: nextVer,
        content: latestText,
        editedBy: actor.id,
        editedByDisplay: 'Mohamed Fouda',
        visibility: 'shared_official',
        changeSummary: found.firstDeliveredAt ? 'إعادة تسليم رسمي بعد التعديل' : 'أول تسليم رسمي لموثق',
        createdAt: now,
      });
      found.officialOwnerDisplay = 'Mohamed Fouda';
      found.status = 'delivered';
      // CRITICAL (§4.2 & §4.3): Only first official delivery sets firstDeliveredAt; 2nd delivery does NOT count as a new script!
      if (!found.firstDeliveredAt) {
        found.firstDeliveredAt = now;
      }
      found.updatedAt = now;

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'script',
        entityId: found.id,
        action: 'script_official_delivered',
        oldState: { status: oldStatus },
        newState: { status: found.status, version: nextVer, firstDeliveredAt: found.firstDeliveredAt },
        reason: note || null,
        visibility: 'shared',
      });

      const mawthoqUsers = state.users.filter((u) => u.organization === 'mawthoq' && u.accountStatus === 'active').map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: mawthoqUsers,
        eventType: 'script_delivered',
        titleAr: `تسليم إسكربت رسمي: ${found.topicCode}`,
        titleEn: `Official script delivered: ${found.topicCode}`,
        bodyAr: `${found.titleAr} (المسؤول الرسمي: Mohamed Fouda)`,
        bodyEn: `${found.titleEn} (Official Owner: Mohamed Fouda)`,
        entityType: 'script',
        entityId: found.id,
      });
      return found;
    });

    broadcastUpdate(action === 'deliver_official' ? 'shared' : 'telegraph', 'workspace:updated');
    return res.json({ script: sc });
  });

  // Mawthoq assigns reviewer & approver per script
  router.post('/scripts/:id/mawthoq-assign', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isMawthoq(actor) || !hasRole(actor, 'mawthoq_admin')) {
      return res.status(403).json({ error: 'فقط مسؤول أدوار موثق يحدد المراجع والمعتمد لكل إسكربت.' });
    }
    const sc = store.mutate((state) => {
      const found = state.scripts.find((s) => s.id === req.params.id);
      if (!found) throw new Error('الإسكربت غير موجود.');
      found.mawthoqReviewerId = req.body?.reviewerId ? String(req.body.reviewerId) : found.mawthoqReviewerId;
      found.mawthoqApproverId = req.body?.approverId ? String(req.body.approverId) : found.mawthoqApproverId;
      found.status = found.status === 'delivered' ? 'under_review' : found.status;
      found.updatedAt = new Date().toISOString();
      return found;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ script: sc });
  });

  // Mawthoq reviews / requests revision / approves / final rejects script
  router.post('/scripts/:id/mawthoq-action', (req: Request, res: Response) => {
    const actor = getActor(req);
    const action = String(req.body?.action ?? '');
    const note = String(req.body?.note ?? '').trim();
    if (!['under_review', 'request_revision', 'approve', 'final_reject'].includes(action)) {
      return res.status(400).json({ error: 'إجراء غير صالح.' });
    }

    const sc = store.mutate((state) => {
      const found = state.scripts.find((s) => s.id === req.params.id);
      if (!found) throw new Error('الإسكربت غير موجود.');

      if (action === 'approve' || action === 'final_reject') {
        if (!canApproveMawthoqScript(actor, found.mawthoqApproverId)) {
          throw new Error('FORBIDDEN: غير معيّن كمعتمد لهذا الإسكربت (لا يُسمح لغير المخول بالاعتماد).');
        }
      } else if (!canReviewMawthoqScript(actor, found.mawthoqReviewerId, found.mawthoqApproverId)) {
        throw new Error('FORBIDDEN: غير معيّن كمراجع لهذا الإسكربت.');
      }

      const now = new Date().toISOString();
      const oldStatus = found.status;
      if (action === 'under_review') found.status = 'under_review';
      else if (action === 'request_revision') found.status = 'revision_requested';
      else if (action === 'approve') {
        found.status = 'approved';
        found.approvedAt = now;
        found.lockedVersion = found.currentVersion;
      } else if (action === 'final_reject') {
        found.status = 'final_rejected';
        found.finalRejectedAt = now;
      }
      found.updatedAt = now;

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'script',
        entityId: found.id,
        action: `mawthoq_script_${action}`,
        oldState: { status: oldStatus },
        newState: { status: found.status, lockedVersion: found.lockedVersion },
        reason: note || null,
        visibility: 'shared',
      });

      const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: foudaIds,
        eventType: `script_${action}`,
        titleAr: `تحديث موثق على الإسكربت ${found.topicCode}: ${action}`,
        titleEn: `MUWTHAQ update on script ${found.topicCode}: ${action}`,
        bodyAr: note || found.titleAr,
        bodyEn: note || found.titleEn,
        entityType: 'script',
        entityId: found.id,
      });
      return found;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ script: sc });
  });

  // ==================== PRODUCTION ORDERS, PREP, FOLDERS, EDITING, REVIEW, DELIVERY & PUBLISHING (§6 - §7) ====================
  // Issue Production Order (ONLY authorized Mawthoq issuer; NEVER auto-starts from script approval!)
  router.post('/orders', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canIssueProductionOrder(actor)) {
      return res.status(403).json({ error: 'فقط المخول بإصدار أوامر التنفيذ في موثق يملك هذا الإجراء.' });
    }
    const scriptId = req.body?.scriptId ? String(req.body.scriptId) : null;
    const materialType = String(req.body?.materialType ?? 'video_ar') as MaterialType;
    const language = (req.body?.language === 'en' ? 'en' : 'ar') as 'ar' | 'en';
    const priority = (['low', 'normal', 'high', 'urgent'].includes(req.body?.priority)
      ? req.body.priority
      : 'normal') as PriorityLevel;
    const clientDueDate = String(req.body?.clientDueDate ?? '');
    if (!clientDueDate) return res.status(400).json({ error: 'يجب تحديد موعد التسليم المطلوب.' });

    const externalLinks = Array.isArray(req.body?.externalLinks)
      ? req.body.externalLinks
          .map((l: { label?: string; url?: string }) => ({
            label: String(l?.label ?? 'Drive Link').trim(),
            url: String(l?.url ?? '').trim(),
          }))
          .filter((l: { url: string }) => l.url)
      : [];
    for (const l of externalLinks) {
      if (!isSafeHttpUrl(l.url)) return res.status(400).json({ error: `رابط خارجي غير صالح: ${l.url}` });
    }

    const order = store.mutate((state) => {
      const now = new Date().toISOString();
      let topicId: string;
      let topicCode: string;
      let titleAr = String(req.body?.titleAr ?? '').trim();
      let titleEn = String(req.body?.titleEn ?? '').trim();
      let lockedScriptVersion: number | null = null;
      let isDirectExternalBrief = false;

      if (scriptId) {
        const sc = state.scripts.find((s) => s.id === scriptId);
        if (!sc) throw new Error('الإسكربت المرتبط غير موجود.');
        if (sc.status !== 'approved') {
          throw new Error('لا يمكن إصدار أمر تنفيذ لإسكربت قبل اعتماده رسميًا.');
        }
        topicId = sc.topicId;
        topicCode = sc.topicCode;
        titleAr = titleAr || sc.titleAr;
        titleEn = titleEn || sc.titleEn;
        lockedScriptVersion = sc.lockedVersion ?? sc.currentVersion;
        sc.lockedVersion = lockedScriptVersion;
        isDirectExternalBrief = sc.sourceType === 'mawthoq_external';
      } else {
        if (!titleAr || !titleEn) throw new Error('يجب إدخال العنوان العربي والإنجليزي للتكليف المباشر.');
        topicId = newId('top');
        topicCode = store.nextTopicCode();
        state.topics.unshift({
          id: topicId,
          topicCode,
          projectId: state.calendar.projectId,
          titleAr,
          titleEn,
          createdBy: actor.id,
          createdAt: now,
        });
        isDirectExternalBrief = true;
      }

      const clientStartDate = String(req.body?.clientStartDate ?? now);
      const timing = evaluateIncomingRequestTiming(
        now,
        clientDueDate,
        state.calendar,
        state.settings.defaultReportTimezone,
      );

      const newOrder: ProductionOrder = {
        id: newId('ord'),
        orderCode: store.nextOrderCode(),
        topicId,
        topicCode,
        titleAr,
        titleEn,
        scriptId,
        lockedScriptVersion,
        isDirectExternalBrief,
        materialType,
        language,
        priority,
        issuedByMawthoq: actor.id,
        instructions: String(req.body?.instructions ?? '').trim(),
        externalLinks,
        internalFolderPath: null,
        clientStartDate,
        clientDueDate,
        slaEffectiveStart: timing.slaEffectiveStartUtc,
        offTimeNotice: timing.noticeAr,
        hasDeadlineConflict: timing.hasDeadlineConflict,
        assignedEditorId: null,
        preassignedByFouda: false,
        editorExpectedStart: null,
        editorExpectedFinish: null,
        editorEtaExceedsDue: false,
        status: 'ordered',
        currentVideoVersion: 0,
        videoVersions: [],
        reviewCycleNumber: 0,
        reviewStages: [],
        revisionNotes: [],
        internalReviewComments: [],
        pauseLogs: [],
        prepStartedAt: null,
        editingStartedAt: null,
        editingFinishedAt: null,
        uploadedToDriveAt: null,
        firstOfficialDeliveredAt: null,
        approvedAt: null,
        finalRejectedAt: null,
        driveDeliveryLink: null,
        publishingStatus: 'pending',
        publishingLinks: [],
        extraProductionRequestId: req.body?.extraProductionRequestId ? String(req.body.extraProductionRequestId) : null,
        createdAt: now,
        updatedAt: now,
      };
      state.orders.unshift(newOrder);

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: newOrder.id,
        action: 'order_issued',
        newState: { orderCode: newOrder.orderCode, topicCode, lockedScriptVersion, isOffTime: timing.isOffTime },
        visibility: 'shared',
      });

      const notifyIds = state.users
        .filter((u) => u.roles.includes('project_manager') || u.roles.includes('materials_reviewer'))
        .map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: notifyIds,
        eventType: 'order_issued',
        titleAr: `أمر تنفيذ جديد: ${newOrder.orderCode} (${topicCode})`,
        titleEn: `New production order: ${newOrder.orderCode} (${topicCode})`,
        bodyAr: timing.noticeAr ? `${titleAr} — ${timing.noticeAr}` : titleAr,
        bodyEn: timing.noticeEn ? `${titleEn} — ${timing.noticeEn}` : titleEn,
        entityType: 'production_order',
        entityId: newOrder.id,
      });

      return { order: newOrder, timing };
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json(order);
  });

  // Safe local/shared folder helper creating 01-Script..08-Revisions under approved root (NEVER deletes/overwrites)
  router.post('/orders/:id/create-folders', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'المجلدات الداخلية خاصة بفريق تليجراف فقط.' });

    const subfolders = [
      '01-Script',
      '02-Raw-Material',
      '03-Voice-Over',
      '04-Graphics',
      '05-Project',
      '06-Preview',
      '07-Final',
      '08-Revisions',
    ];

    const result = store.mutate((state) => {
      const order = state.orders.find((o) => o.id === req.params.id);
      if (!order) throw new Error('أمر التنفيذ غير موجود.');

      const manualPath = req.body?.manualPath ? String(req.body.manualPath).trim() : null;
      const safeOrderCode = order.orderCode.replace(/[^a-zA-Z0-9_-]/g, '');
      const year = order.createdAt.slice(0, 4);
      const month = order.createdAt.slice(5, 7);

      if (manualPath) {
        order.internalFolderPath = manualPath;
        order.updatedAt = new Date().toISOString();
        return { mode: 'manual_linked', folderPath: manualPath, subfolders };
      }

      const approvedRoot = state.settings.approvedMediaRoot?.trim();
      if (!approvedRoot) {
        const suggested = path.join('TelegraphShare', year, month, safeOrderCode);
        order.internalFolderPath = suggested;
        order.updatedAt = new Date().toISOString();
        return {
          mode: 'manual_copy_fallback',
          folderPath: suggested,
          subfolders,
          noteAr: 'لم يُضبط جذر مجلد محلي مصرح بعد في الإعدادات. يمكنك نسخ المسار المقترح يدويًا دون افتراض فتح مسار الشبكة من المتصفح.',
        };
      }

      const resolvedRoot = path.resolve(approvedRoot);
      const targetDir = path.resolve(resolvedRoot, year, month, safeOrderCode);
      if (!targetDir.startsWith(resolvedRoot + path.sep)) {
        throw new Error('مسار خارج الجذر المصرح به.');
      }

      fs.mkdirSync(targetDir, { recursive: true });
      for (const sub of subfolders) {
        const subPath = path.join(targetDir, sub);
        if (!fs.existsSync(subPath)) {
          fs.mkdirSync(subPath, { recursive: true });
        }
      }
      order.internalFolderPath = targetDir;
      order.updatedAt = new Date().toISOString();
      return { mode: 'created_on_disk', folderPath: targetDir, subfolders };
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json(result);
  });

  // Mosallam Prep actions (receive, start, pause/resume with reason, mark ready)
  router.post('/orders/:id/prep', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'materials_reviewer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'إجراءات التجهيز متاحة لمحمد مسلم أو مدير المشروع فقط.' });
    }
    const action = String(req.body?.action ?? '');
    const reason = String(req.body?.reason ?? '').trim();
    const justifiedWait = Boolean(req.body?.justifiedWait ?? true);

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const now = new Date().toISOString();
      const oldStatus = o.status;

      if (action === 'receive') {
        o.status = 'prep_received';
      } else if (action === 'start') {
        o.status = 'prep_in_progress';
        if (!o.prepStartedAt) o.prepStartedAt = now;
      } else if (action === 'pause') {
        if (!reason) throw new Error('يجب ذكر سبب التوقف/الانتظار.');
        o.status = 'prep_paused';
        o.pauseLogs.push({ id: newId('ps'), stage: 'prep', reason, justifiedWait, pausedAt: now, resumedAt: null, actorId: actor.id });
      } else if (action === 'resume') {
        o.status = 'prep_in_progress';
        const openPause = [...o.pauseLogs].reverse().find((p) => p.stage === 'prep' && !p.resumedAt);
        if (openPause) openPause.resumedAt = now;
      } else if (action === 'ready') {
        o.status = 'prep_ready';
      } else if (action === 'escalate_fouda') {
        const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: foudaIds,
          eventType: 'prep_escalated',
          titleAr: `تصعيد إداري من التجهيز: ${o.orderCode}`,
          titleEn: `Prep escalation: ${o.orderCode}`,
          bodyAr: reason || 'يحتاج متابعة إدارية مع موثق.',
          bodyEn: reason || 'Requires PM follow-up with MUWTHAQ.',
          entityType: 'production_order',
          entityId: o.id,
        });
      } else {
        throw new Error('إجراء تجهيز غير صالح.');
      }

      o.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: `prep_${action}`,
        oldState: { status: oldStatus },
        newState: { status: o.status },
        reason: reason || null,
        visibility: 'internal_only',
      });
      return o;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ order });
  });

  // Non-scoring operational editor recommendation (§6)
  router.get('/orders/:id/recommend-editor', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'ترشيح المونتير داخلي لتليجراف فقط.' });
    const state = store.getState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'أمر التنفيذ غير موجود.' });
    const rec = recommendEditorForOrder({
      editors: state.users,
      orders: state.orders,
      leaves: state.leaves,
      calendar: state.calendar,
      targetOrder: order,
    });
    return res.json(rec);
  });

  // Manual Editor Assignment (Fouda pre-assign / reassign with reason OR Mosallam manual selection; NEVER auto-assigned)
  router.post('/orders/:id/assign-editor', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'materials_reviewer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'إسناد المونتير متاح لمحمد مسلم أو محمد فودة فقط.' });
    }
    const editorId = String(req.body?.editorId ?? '');
    const reason = String(req.body?.reason ?? '').trim();

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const editor = state.users.find((u) => u.id === editorId && u.roles.includes('video_editor'));
      if (!editor) throw new Error('المونتير المختار غير صالح.');

      const isReassign = Boolean(o.assignedEditorId && o.assignedEditorId !== editorId);
      if (isReassign && !hasRole(actor, 'project_manager') && !isGmAdmin(actor)) {
        throw new Error('FORBIDDEN: إعادة إسناد المونتير متاحة لمحمد فودة (مدير المشروع) فقط مع ذكر السبب.');
      }
      if (isReassign && !reason) {
        throw new Error('يجب ذكر سبب إعادة الإسناد.');
      }

      const prevEditor = o.assignedEditorId;
      o.assignedEditorId = editor.id;
      o.preassignedByFouda = hasRole(actor, 'project_manager') && o.status === 'ordered';
      if (['prep_ready', 'prep_in_progress', 'prep_received', 'ordered'].includes(o.status)) {
        o.status = 'editing_assigned';
      }
      o.updatedAt = new Date().toISOString();

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: isReassign ? 'editor_reassigned' : 'editor_assigned',
        oldState: { assignedEditorId: prevEditor },
        newState: { assignedEditorId: editor.id },
        reason: reason || null,
        visibility: 'internal_only',
      });

      store.notifyUsers({
        recipientUserIds: [editor.id],
        eventType: 'editing_assigned',
        titleAr: `مهمة مونتاج جديدة: ${o.orderCode}`,
        titleEn: `New editing assignment: ${o.orderCode}`,
        bodyAr: o.titleAr,
        bodyEn: o.titleEn,
        entityType: 'production_order',
        entityId: o.id,
      });
      return o;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ order });
  });

  // Editor lifecycle: receive, return_missing, accept_eta, start, pause, resume, finish_submit_mosallam
  router.post('/orders/:id/editing', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'video_editor') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'إجراءات المونتاج متاحة للمونتير المعين فقط.' });
    }
    const action = String(req.body?.action ?? '');
    const reason = String(req.body?.reason ?? '').trim();

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      if (hasRole(actor, 'video_editor') && !isGmAdmin(actor) && !hasRole(actor, 'project_manager') && o.assignedEditorId !== actor.id) {
        throw new Error('FORBIDDEN: هذه المهمة مسندة لمونتير آخر.');
      }
      const now = new Date().toISOString();
      const oldStatus = o.status;

      if (action === 'receive') {
        o.status = 'editing_received';
      } else if (action === 'return_missing') {
        if (!reason) throw new Error('يجب توضيح النواقص عند الإرجاع لمحمد مسلم.');
        o.status = 'editing_returned_missing';
        const mosallamIds = state.users.filter((u) => u.roles.includes('materials_reviewer')).map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: mosallamIds,
          eventType: 'materials_missing',
          titleAr: `نواقص ماتريال في ${o.orderCode}`,
          titleEn: `Missing materials in ${o.orderCode}`,
          bodyAr: reason,
          bodyEn: reason,
          entityType: 'production_order',
          entityId: o.id,
        });
      } else if (action === 'accept_eta') {
        const expectedStart = String(req.body?.expectedStart ?? now);
        const expectedFinish = String(req.body?.expectedFinish ?? o.clientDueDate);
        o.editorExpectedStart = expectedStart;
        o.editorExpectedFinish = expectedFinish;
        o.editorEtaExceedsDue = Date.parse(expectedFinish) > Date.parse(o.clientDueDate);
        o.status = req.body?.startNow ? 'editing_in_progress' : 'editing_received';
        if (req.body?.startNow && !o.editingStartedAt) o.editingStartedAt = now;
        if (o.editorEtaExceedsDue) {
          const foudaIds = state.users.filter((u) => u.roles.includes('project_manager')).map((u) => u.id);
          store.notifyUsers({
            recipientUserIds: foudaIds,
            eventType: 'eta_exceeds_due',
            titleAr: `تنبيه تجاوز الموعد المتوقع: ${o.orderCode}`,
            titleEn: `ETA exceeds client due date: ${o.orderCode}`,
            bodyAr: `الانتهاء المتوقع للمونتاج (${expectedFinish.slice(0, 16)}) يتجاوز موعد التسليم (${o.clientDueDate.slice(0, 16)}).`,
            bodyEn: `Expected finish (${expectedFinish.slice(0, 16)}) exceeds due date (${o.clientDueDate.slice(0, 16)}).`,
            entityType: 'production_order',
            entityId: o.id,
          });
        }
      } else if (action === 'start') {
        o.status = 'editing_in_progress';
        if (!o.editingStartedAt) o.editingStartedAt = now;
      } else if (action === 'pause') {
        if (!reason) throw new Error('يجب ذكر سبب التوقف.');
        o.status = 'editing_paused';
        o.pauseLogs.push({ id: newId('ps'), stage: 'editing', reason, justifiedWait: Boolean(req.body?.justifiedWait), pausedAt: now, resumedAt: null, actorId: actor.id });
      } else if (action === 'resume') {
        o.status = 'editing_in_progress';
        const openPause = [...o.pauseLogs].reverse().find((p) => p.stage === 'editing' && !p.resumedAt);
        if (openPause) openPause.resumedAt = now;
      } else if (action === 'finish_submit_mosallam') {
        const internalCopyPath = String(req.body?.internalCopyPath ?? o.internalFolderPath ?? '').trim();
        const durationSec = typeof req.body?.durationSec === 'number' ? req.body.durationSec : null;
        const nextVer = o.currentVideoVersion + 1;
        o.currentVideoVersion = nextVer;
        o.editingFinishedAt = now;
        o.videoVersions.push({
          versionNumber: nextVer,
          internalCopyPath: internalCopyPath || null,
          driveLink: null,
          durationSec,
          uploadedBy: null,
          uploadedAt: null,
          officiallyDeliveredAt: null,
          deliveredBy: null,
          notes: reason || null,
        });
        // Submitted strictly to Mosallam alone for internal review
        o.status = 'internal_review_mosallam';
        const mosallamIds = state.users.filter((u) => u.roles.includes('materials_reviewer')).map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: mosallamIds,
          eventType: 'internal_video_review',
          titleAr: `نسخة V${nextVer} جاهزة لمراجعتك الداخلية: ${o.orderCode}`,
          titleEn: `Version V${nextVer} ready for internal review: ${o.orderCode}`,
          bodyAr: o.titleAr,
          bodyEn: o.titleEn,
          entityType: 'production_order',
          entityId: o.id,
        });
      } else {
        throw new Error('إجراء مونتاج غير صالح.');
      }

      o.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: `editing_${action}`,
        oldState: { status: oldStatus },
        newState: { status: o.status, currentVideoVersion: o.currentVideoVersion },
        reason: reason || null,
        visibility: 'internal_only',
      });
      return o;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ order });
  });

  // Mosallam Internal Review against script (timecoded comments, return to editor, or approve for Drive upload)
  router.post('/orders/:id/internal-review', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'materials_reviewer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'المراجعة الداخلية للفيديو خاصة بمحمد مسلم أو الإدارة.' });
    }
    const decision = String(req.body?.decision ?? '');
    const timecode = String(req.body?.timecode ?? '00:00').trim();
    const note = String(req.body?.note ?? '').trim();

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const now = new Date().toISOString();
      if (note) {
        o.internalReviewComments.push({
          id: newId('irc'),
          timecode,
          note,
          authorId: actor.id,
          createdAt: now,
        });
      }
      if (decision === 'return_editor') {
        o.status = 'internal_revision_needed';
        if (o.assignedEditorId) {
          store.notifyUsers({
            recipientUserIds: [o.assignedEditorId],
            eventType: 'internal_revision',
            titleAr: `ملاحظات مراجعة داخلية على ${o.orderCode}`,
            titleEn: `Internal review feedback on ${o.orderCode}`,
            bodyAr: `[${timecode}] ${note}`,
            bodyEn: `[${timecode}] ${note}`,
            entityType: 'production_order',
            entityId: o.id,
          });
        }
      } else if (decision === 'approve_for_upload') {
        o.status = 'awaiting_drive_upload';
        if (o.assignedEditorId) {
          store.notifyUsers({
            recipientUserIds: [o.assignedEditorId],
            eventType: 'ready_for_drive_upload',
            titleAr: `تم اعتماد المراجعة الداخلية — ارفع ${o.orderCode} على درايف موثق`,
            titleEn: `Internal review approved — upload ${o.orderCode} to MUWTHAQ Drive`,
            bodyAr: o.titleAr,
            bodyEn: o.titleEn,
            entityType: 'production_order',
            entityId: o.id,
          });
        }
      } else if (decision !== 'comment_only') {
        throw new Error('قرار مراجعة داخلية غير صالح.');
      }
      o.updatedAt = now;
      return o;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ order });
  });

  // Editor uploads final video to Mawthoq Drive & pastes link (CRITICAL §6: Upload ALONE ≠ Delivered!)
  router.post('/orders/:id/drive-upload', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'رفع الملفات على درايف موثق متاح لفريق تليجراف فقط.' });
    const driveLink = String(req.body?.driveLink ?? '').trim();
    if (!isSafeHttpUrl(driveLink)) {
      return res.status(400).json({ error: 'يجب إدخال رابط درايف/SharePoint/OneDrive صحيح يبدأ بـ https://' });
    }

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const now = new Date().toISOString();
      o.driveDeliveryLink = driveLink;
      o.uploadedToDriveAt = now;
      o.status = 'uploaded_pending_verify'; // NOT Delivered yet!
      if (o.videoVersions.length === 0) {
        o.currentVideoVersion = 1;
        o.videoVersions.push({
          versionNumber: 1,
          internalCopyPath: o.internalFolderPath,
          driveLink,
          durationSec: null,
          uploadedBy: actor.id,
          uploadedAt: now,
          officiallyDeliveredAt: null,
          deliveredBy: null,
          notes: null,
        });
      } else {
        const latest = o.videoVersions[o.videoVersions.length - 1];
        latest.driveLink = driveLink;
        latest.uploadedBy = actor.id;
        latest.uploadedAt = now;
      }
      o.updatedAt = now;

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: 'drive_uploaded_pending_verify',
        newState: { driveLink, uploadedToDriveAt: now },
        visibility: 'internal_only',
      });

      const mosallamIds = state.users.filter((u) => u.roles.includes('materials_reviewer')).map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: mosallamIds,
        eventType: 'drive_uploaded',
        titleAr: `تم الرفع على درايف — بانتظار تحققك وتسليمك الرسمي: ${o.orderCode}`,
        titleEn: `Uploaded to Drive — pending your verification & official delivery: ${o.orderCode}`,
        bodyAr: 'تنبيه: الرفع وحده لا يُحتسب تسليمًا رسميًا.',
        bodyEn: 'Note: Upload alone does not count as Official Delivery.',
        entityType: 'production_order',
        entityId: o.id,
      });
      return o;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ order });
  });

  // Mosallam verifies link manually & executes SEPARATE Official Delivery (`Delivered`) — counts ONCE in KPI!
  router.post('/orders/:id/official-deliver', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'materials_reviewer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'التسليم الرسمي للفيديو يُنفذ عبر محمد مسلم بعد التحقق من الرابط.' });
    }
    const verifiedLinkConfirmed = Boolean(req.body?.verifiedLinkConfirmed);
    if (!verifiedLinkConfirmed) {
      return res.status(400).json({ error: 'يرجى تأكيد التحقق اليدوي من الرابط وصحة النسخة وإتاحتها (النظام لا يزعم التحقق التلقائي من رابط خاص).' });
    }

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      if (!o.driveDeliveryLink) throw new Error('لا يوجد رابط مرفوع للتسليم الرسمي.');

      const now = new Date().toISOString();
      const oldStatus = o.status;
      o.status = 'delivered';
      // CRITICAL (§6 & §9): Record firstOfficialDeliveredAt ONCE; revisions V2+ do NOT duplicate KPI!
      if (!o.firstOfficialDeliveredAt) {
        o.firstOfficialDeliveredAt = now;
      }
      const latest = o.videoVersions[o.videoVersions.length - 1];
      if (latest) {
        latest.officiallyDeliveredAt = now;
        latest.deliveredBy = actor.id;
      }

      // Start fresh review cycle for revised versions preserving previous cycles (§7)
      o.reviewCycleNumber += 1;
      if (o.reviewStages.length > 0) {
        const templateStages = o.reviewStages
          .filter((s) => s.cycleNumber === Math.max(1, o.reviewCycleNumber - 1))
          .sort((a, b) => a.stageOrder - b.stageOrder);
        if (o.reviewCycleNumber > 1 && templateStages.length > 0) {
          for (const st of templateStages) {
            o.reviewStages.push({
              ...st,
              id: newId('rvs'),
              cycleNumber: o.reviewCycleNumber,
              videoVersion: o.currentVideoVersion,
              status: 'pending',
              notes: null,
              timecodeNotes: [],
              alternateFileLink: null,
              decidedAt: null,
            });
          }
        }
      }

      // If linked to an approved Extra Production request, mark credited once upon actual delivery
      if (o.extraProductionRequestId) {
        const ex = state.extraProductionRequests.find((r) => r.id === o.extraProductionRequestId);
        if (ex && ex.status === 'approved' && !ex.creditedOnce) {
          ex.status = 'credited';
          ex.creditedOnce = true;
        }
      }

      o.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: 'video_official_delivered',
        oldState: { status: oldStatus },
        newState: {
          status: 'delivered',
          videoVersion: o.currentVideoVersion,
          firstOfficialDeliveredAt: o.firstOfficialDeliveredAt,
          reviewCycleNumber: o.reviewCycleNumber,
        },
        visibility: 'shared',
      });

      const notifyIds = state.users
        .filter((u) => (u.organization === 'mawthoq' && u.accountStatus === 'active') || u.roles.includes('project_manager'))
        .map((u) => u.id);
      store.notifyUsers({
        recipientUserIds: notifyIds,
        eventType: 'video_delivered',
        titleAr: `تسليم رسمي للفيديو ${o.orderCode} (V${o.currentVideoVersion})`,
        titleEn: `Official video delivery ${o.orderCode} (V${o.currentVideoVersion})`,
        bodyAr: o.titleAr,
        bodyEn: o.titleEn,
        entityType: 'production_order',
        entityId: o.id,
      });
      return o;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ order });
  });

  // Mawthoq configures customizable multi-stage video review workflow (locked per cycle)
  router.post('/orders/:id/review-stages', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isMawthoq(actor)) return res.status(403).json({ error: 'مسارات مراجعة الفيديو تحددها موثق فقط.' });
    const stagesInput = Array.isArray(req.body?.stages) ? req.body.stages : [];
    if (stagesInput.length === 0) return res.status(400).json({ error: 'أضف مرحلة مراجعة واحدة على الأقل.' });

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const cycle = Math.max(1, o.reviewCycleNumber);
      const alreadyLocked = o.reviewStages.some((s) => s.cycleNumber === cycle && s.status !== 'pending');
      if (alreadyLocked) {
        throw new Error('مسار المراجعة مثبت لهذه الدورة بعد بدء القرارات ولا يمكن تعديله إلا في دورة جديدة.');
      }
      o.reviewStages = o.reviewStages.filter((s) => s.cycleNumber !== cycle);
      const created: VideoReviewStage[] = stagesInput.map((st: Record<string, unknown>, idx: number) => ({
        id: newId('rvs'),
        stageOrder: idx + 1,
        titleAr: String(st.titleAr ?? `مرحلة ${idx + 1}`),
        titleEn: String(st.titleEn ?? `Stage ${idx + 1}`),
        reviewerUserId: String(st.reviewerUserId ?? actor.id),
        isFinalApproval: idx === stagesInput.length - 1,
        cycleNumber: cycle,
        videoVersion: Math.max(1, o.currentVideoVersion),
        status: 'pending',
        notes: null,
        timecodeNotes: [],
        alternateFileLink: null,
        decidedAt: null,
      }));
      o.reviewStages.push(...created);
      if (o.status === 'delivered') o.status = 'under_review';
      o.updatedAt = new Date().toISOString();
      return o;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ order });
  });

  // Mawthoq stage review decision: enforces stage order (no skipping!), blocks approving old versions, separates revision_requested vs final_rejected
  router.post('/orders/:id/review-decision', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isMawthoq(actor)) return res.status(403).json({ error: 'قرار مراجعة الفيديو خاص بفريق موثق.' });
    const stageId = String(req.body?.stageId ?? '');
    const decision = String(req.body?.decision ?? '');
    const targetVideoVersion = Number(req.body?.videoVersion ?? 0);
    const notes = String(req.body?.notes ?? '').trim();
    const alternateFileLink = req.body?.alternateFileLink ? String(req.body.alternateFileLink).trim() : null;
    if (!['approved', 'revision_requested', 'final_rejected'].includes(decision)) {
      return res.status(400).json({ error: 'قرار غير صالح.' });
    }
    if (alternateFileLink && !isSafeHttpUrl(alternateFileLink)) {
      return res.status(400).json({ error: 'رابط ملف بديل غير صالح.' });
    }

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      if (targetVideoVersion && targetVideoVersion < o.currentVideoVersion) {
        throw new Error(`ممنوع اعتماد أو مراجعة نسخة قديمة (V${targetVideoVersion}). النسخة الحالية هي V${o.currentVideoVersion}.`);
      }

      const stage = o.reviewStages.find((s) => s.id === stageId);
      if (!stage) throw new Error('مرحلة المراجعة غير موجودة.');
      if (stage.videoVersion < o.currentVideoVersion) {
        throw new Error('لا يمكن اعتماد مرحلة تخص نسخة فيديو قديمة.');
      }
      if (stage.reviewerUserId !== actor.id && !hasRole(actor, 'mawthoq_admin')) {
        throw new Error('FORBIDDEN: غير مخول لاتخاذ قرار في هذه المرحلة (المراجع المعين فقط).');
      }

      // Enforce sequential stage order (NO skipping stages!)
      const priorIncomplete = o.reviewStages.some(
        (s) => s.cycleNumber === stage.cycleNumber && s.stageOrder < stage.stageOrder && s.status !== 'approved',
      );
      if (priorIncomplete) {
        throw new Error('لا يمكن تخطي مراحل المراجعة السابقة قبل اعتمادها بالترتيب.');
      }

      const now = new Date().toISOString();
      stage.status = decision as VideoReviewStage['status'];
      stage.notes = notes || null;
      stage.alternateFileLink = alternateFileLink;
      stage.decidedAt = now;
      if (req.body?.timecode && notes) {
        stage.timecodeNotes.push({
          timecode: String(req.body.timecode),
          note: notes,
          authorId: actor.id,
          createdAt: now,
        });
      }

      if (decision === 'approved') {
        const remaining = o.reviewStages.some(
          (s) => s.cycleNumber === stage.cycleNumber && s.status !== 'approved',
        );
        if (!remaining) {
          o.status = 'approved';
          o.approvedAt = now;
          if (o.publishingStatus === 'pending') o.publishingStatus = 'approved';
        } else {
          o.status = 'under_review';
        }
      } else if (decision === 'revision_requested') {
        o.status = 'revision_requested';
        // Sole intake point: Mosallam + notify Fouda (§7)
        const targets = state.users
          .filter((u) => u.roles.includes('materials_reviewer') || u.roles.includes('project_manager'))
          .map((u) => u.id);
        store.notifyUsers({
          recipientUserIds: targets,
          eventType: 'video_revision_requested',
          titleAr: `طلب تعديل فيديو من موثق: ${o.orderCode}`,
          titleEn: `Video revision requested by MUWTHAQ: ${o.orderCode}`,
          bodyAr: notes || 'تم استلام طلب تعديل عند محمد مسلم لتقسيم الملاحظات.',
          bodyEn: notes || 'Revision request received by Mohamed Mosallam for routing.',
          entityType: 'production_order',
          entityId: o.id,
        });
      } else if (decision === 'final_rejected') {
        o.status = 'final_rejected';
        o.finalRejectedAt = now;
      }

      o.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'production_order',
        entityId: o.id,
        action: `video_review_${decision}`,
        newState: { stageOrder: stage.stageOrder, videoVersion: stage.videoVersion, status: o.status },
        reason: notes || null,
        visibility: 'shared',
      });
      return o;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ order });
  });

  // Mosallam splits revision request into multi-item notes routed to specialists
  router.post('/orders/:id/revision-notes', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor) || (!hasRole(actor, 'materials_reviewer') && !hasRole(actor, 'project_manager') && !isGmAdmin(actor))) {
      return res.status(403).json({ error: 'تقسيم ملاحظات تعديل الفيديو يتم عبر محمد مسلم فقط.' });
    }
    const items = Array.isArray(req.body?.notes) ? req.body.notes : [req.body];

    const created = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const now = new Date().toISOString();
      const out: VideoRevisionNote[] = [];

      for (const raw of items) {
        const category = String(raw?.category ?? 'technical_editor') as VideoRevisionNote['category'];
        let ownerUserId = String(raw?.ownerUserId ?? '');
        if (!ownerUserId) {
          if (category === 'technical_editor') ownerUserId = o.assignedEditorId || '';
          else if (category === 'raw_mosallam') ownerUserId = actor.id;
          else ownerUserId = state.users.find((u) => u.roles.includes('project_manager'))?.id || actor.id;
        }
        const rn: VideoRevisionNote = {
          id: newId('rvn'),
          cycleNumber: Math.max(1, o.reviewCycleNumber),
          category,
          ownerUserId,
          timecode: String(raw?.timecode ?? '00:00'),
          reason: String(raw?.reason ?? '').trim(),
          attachmentUrl: raw?.attachmentUrl && isSafeHttpUrl(String(raw.attachmentUrl)) ? String(raw.attachmentUrl) : null,
          status: 'open',
          resolvedBy: null,
          resolvedAt: null,
          createdBy: actor.id,
          createdAt: now,
        };
        if (!rn.reason) throw new Error('يجب كتابة تفاصيل كل ملاحظة تعديل.');
        o.revisionNotes.push(rn);
        out.push(rn);
      }
      o.updatedAt = now;
      return out;
    });

    broadcastUpdate('telegraph', 'workspace:updated');
    return res.status(201).json({ revisionNotes: created });
  });

  router.patch('/orders/:id/revision-notes/:nid/resolve', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'إجراء داخلي لتليجراف فقط.' });
    const note = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      const found = o?.revisionNotes.find((n) => n.id === req.params.nid);
      if (!found) throw new Error('الملاحظة غير موجودة.');
      found.status = 'resolved';
      found.resolvedBy = actor.id;
      found.resolvedAt = new Date().toISOString();
      return found;
    });
    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ revisionNote: note });
  });

  // ==================== EXTRA PRODUCTION REQUESTS (§7: Strict Sequential Fouda -> Walid -> Mawthoq) ====================
  router.post('/extra-production', (req: Request, res: Response) => {
    const actor = getActor(req);
    const originalOrderId = String(req.body?.originalOrderId ?? '');
    const changeDescription = String(req.body?.changeDescription ?? '').trim();
    const reason = String(req.body?.reason ?? '').trim();
    if (!originalOrderId || !changeDescription || !reason) {
      return res.status(400).json({ error: 'يجب تحديد الأصل ووصف التغيير الجوهري والأسباب.' });
    }

    const extraReq = store.mutate((state) => {
      const orig = state.orders.find((o) => o.id === originalOrderId);
      if (!orig) throw new Error('أمر التنفيذ الأصلي غير موجود.');
      const item: ExtraProductionRequest = {
        id: newId('exp'),
        originalOrderId: orig.id,
        newOrderId: req.body?.newOrderId ? String(req.body.newOrderId) : null,
        topicCode: orig.topicCode,
        changeDescription,
        originalVersionRef: String(req.body?.originalVersionRef ?? `V${orig.currentVideoVersion}`),
        originalDurationSec: Number(req.body?.originalDurationSec ?? 0),
        newVersionRef: String(req.body?.newVersionRef ?? 'V2 Substantial Re-edit'),
        newDurationSec: Number(req.body?.newDurationSec ?? 0),
        requestingParty: String(req.body?.requestingParty ?? (isMawthoq(actor) ? 'MUWTHAQ' : 'Telegraph Egypt')),
        reason,
        status: 'pending_fouda',
        foudaDecision: null,
        foudaDecidedBy: null,
        foudaDecidedAt: null,
        foudaNote: null,
        walidDecision: null,
        walidDecidedBy: null,
        walidDecidedAt: null,
        walidNote: null,
        mawthoqDecision: null,
        mawthoqDecidedBy: null,
        mawthoqDecidedAt: null,
        mawthoqNote: null,
        creditedOnce: false,
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
      };
      state.extraProductionRequests.unshift(item);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'extra_production',
        entityId: item.id,
        action: 'extra_production_requested',
        newState: { topicCode: item.topicCode, status: item.status },
        reason,
        visibility: 'shared',
      });
      return item;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ extraProductionRequest: extraReq });
  });

  router.post('/extra-production/:id/decide', (req: Request, res: Response) => {
    const actor = getActor(req);
    const decision = String(req.body?.decision ?? '');
    const note = String(req.body?.note ?? '').trim();
    if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'قرار غير صالح.' });

    const updated = store.mutate((state) => {
      const ex = state.extraProductionRequests.find((r) => r.id === req.params.id);
      if (!ex) throw new Error('طلب الإنتاج الإضافي غير موجود.');
      const now = new Date().toISOString();

      // Strict sequential order: Fouda -> Walid -> Mawthoq!
      if (ex.status === 'pending_fouda') {
        if (!hasRole(actor, 'project_manager')) {
          throw new Error('FORBIDDEN: المرحلة الأولى تتطلب مراجعة محمد فودة (مدير المشروع) أولاً.');
        }
        ex.foudaDecision = decision as 'approved' | 'rejected';
        ex.foudaDecidedBy = actor.id;
        ex.foudaDecidedAt = now;
        ex.foudaNote = note || null;
        ex.status = decision === 'approved' ? 'pending_walid' : 'rejected';
      } else if (ex.status === 'pending_walid') {
        if (!isGmAdmin(actor)) {
          throw new Error('FORBIDDEN: المرحلة الثانية تتطلب موافقة وليد (المدير العام) بعد محمد فودة.');
        }
        ex.walidDecision = decision as 'approved' | 'rejected';
        ex.walidDecidedBy = actor.id;
        ex.walidDecidedAt = now;
        ex.walidNote = note || null;
        ex.status = decision === 'approved' ? 'pending_mawthoq' : 'rejected';
      } else if (ex.status === 'pending_mawthoq') {
        if (!isMawthoq(actor) || (!hasRole(actor, 'mawthoq_video_approver') && !hasRole(actor, 'mawthoq_admin') && !hasRole(actor, 'mawthoq_order_issuer'))) {
          throw new Error('FORBIDDEN: المرحلة الثالثة تتطلب اعتماد مخول موثق.');
        }
        ex.mawthoqDecision = decision as 'approved' | 'rejected';
        ex.mawthoqDecidedBy = actor.id;
        ex.mawthoqDecidedAt = now;
        ex.mawthoqNote = note || null;
        if (decision === 'approved') {
          const linkedOrder = ex.newOrderId ? state.orders.find((o) => o.id === ex.newOrderId) : null;
          if (linkedOrder && linkedOrder.firstOfficialDeliveredAt) {
            ex.status = 'credited';
            ex.creditedOnce = true;
          } else {
            ex.status = 'approved'; // Waits for actual delivery before counting +1
          }
        } else {
          ex.status = 'rejected';
        }
      } else {
        throw new Error('تم حسم طلب الإنتاج الإضافي مسبقًا.');
      }

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'extra_production',
        entityId: ex.id,
        action: `extra_production_${decision}`,
        newState: { status: ex.status, creditedOnce: ex.creditedOnce },
        reason: note || null,
        visibility: 'shared',
      });
      return ex;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ extraProductionRequest: updated });
  });

  // ==================== PUBLISHING TRACKER (§7) ====================
  router.post('/orders/:id/publishing', (req: Request, res: Response) => {
    const actor = getActor(req);
    const allowed =
      isMawthoq(actor) ||
      hasRole(actor, 'materials_reviewer') ||
      hasRole(actor, 'project_manager') ||
      isGmAdmin(actor);
    if (!allowed) return res.status(403).json({ error: 'تسجيل النشر متاح لموثق أو محمد مسلم أو محمد فودة فقط.' });

    const order = store.mutate((state) => {
      const o = state.orders.find((x) => x.id === req.params.id);
      if (!o) throw new Error('أمر التنفيذ غير موجود.');
      const now = new Date().toISOString();
      if (req.body?.publishingStatus) {
        o.publishingStatus = req.body.publishingStatus as PublishingStatus;
      }
      if (req.body?.link && req.body.link.url) {
        const url = String(req.body.link.url).trim();
        if (!isSafeHttpUrl(url)) throw new Error('رابط نشر غير صالح.');
        const entry: PublishingLink = {
          id: newId('pub'),
          platform: req.body.link.platform || 'Other',
          url,
          publishedAt: String(req.body.link.publishedAt || now),
          recordedBy: actor.fullNameAr,
          updatedAt: now,
        };
        o.publishingLinks.push(entry);
        if (!req.body?.publishingStatus) o.publishingStatus = 'published';

        // Sync linked script publishing status & link if present (§7)
        if (o.scriptId) {
          const sc = state.scripts.find((s) => s.id === o.scriptId);
          if (sc) {
            sc.publishingLinks.push(entry);
            sc.publishingStatus = o.publishingStatus;
            sc.updatedAt = now;
          }
        }
      }
      o.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'publishing',
        entityId: o.id,
        action: 'publishing_updated',
        newState: { publishingStatus: o.publishingStatus, linkCount: o.publishingLinks.length },
        visibility: 'shared',
      });
      return o;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ order });
  });

  // ==================== LEAVES & EXCEPTIONAL WORK REQUESTS (§5) ====================
  router.post('/leaves', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isTelegraph(actor)) return res.status(403).json({ error: 'إجازات الفريق داخلية لتليجراف فقط.' });
    const leave = store.mutate((state) => {
      const targetUserId = isGmAdmin(actor) || hasRole(actor, 'project_manager')
        ? String(req.body?.userId || actor.id)
        : actor.id;
      const startDate = String(req.body?.startDate ?? '');
      const endDate = String(req.body?.endDate ?? '');
      if (!startDate || !endDate || endDate < startDate) throw new Error('تواريخ الإجازة غير صالحة.');
      const item = {
        id: newId('lv'),
        projectId: state.calendar.projectId,
        userId: targetUserId,
        leaveType: (req.body?.leaveType || 'annual') as 'annual' | 'sick' | 'emergency' | 'official' | 'exceptional',
        startDate,
        endDate,
        status: isGmAdmin(actor) ? ('approved' as const) : ('pending' as const),
        reason: String(req.body?.reason ?? '').trim(),
        decidedBy: isGmAdmin(actor) ? actor.id : null,
        decidedAt: isGmAdmin(actor) ? new Date().toISOString() : null,
        decisionNote: null,
        createdAt: new Date().toISOString(),
      };
      state.leaves.unshift(item);
      return item;
    });
    broadcastUpdate('telegraph', 'workspace:updated');
    return res.status(201).json({ leave });
  });

  router.patch('/leaves/:id/decide', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isGmAdmin(actor) && !hasRole(actor, 'project_manager')) {
      return res.status(403).json({ error: 'اعتماد الإجازات متاح للإدارة فقط.' });
    }
    const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
    const leave = store.mutate((state) => {
      const lv = state.leaves.find((l) => l.id === req.params.id);
      if (!lv) throw new Error('طلب الإجازة غير موجود.');
      lv.status = decision;
      lv.decidedBy = actor.id;
      lv.decidedAt = new Date().toISOString();
      lv.decisionNote = req.body?.note ? String(req.body.note) : null;
      return lv;
    });
    broadcastUpdate('telegraph', 'workspace:updated');
    return res.json({ leave });
  });

  // Exceptional work during off-days: requires 2 sequential approvals (Fouda first, then Walid!)
  // Final decision overrides/supersedes prior conflicting requests for same date/order (§5)
  router.post('/exceptional-work', (req: Request, res: Response) => {
    const actor = getActor(req);
    const requestedForDate = String(req.body?.requestedForDate ?? '').trim();
    const reason = String(req.body?.reason ?? '').trim();
    if (!requestedForDate || !reason) return res.status(400).json({ error: 'يجب تحديد تاريخ التنفيذ الاستثنائي والسبب.' });

    const item = store.mutate((state) => {
      const rec = {
        id: newId('exw'),
        projectId: state.calendar.projectId,
        topicCode: req.body?.topicCode ? String(req.body.topicCode) : null,
        orderId: req.body?.orderId ? String(req.body.orderId) : null,
        requestedBy: actor.id,
        requestedForDate,
        reason,
        status: 'pending_fouda' as const,
        foudaDecision: null,
        foudaDecidedBy: null,
        foudaDecidedAt: null,
        foudaNote: null,
        walidDecision: null,
        walidDecidedBy: null,
        walidDecidedAt: null,
        walidNote: null,
        keepForRegularWorkday: true,
        createdAt: new Date().toISOString(),
      };
      state.exceptionalRequests.unshift(rec);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'exceptional_work',
        entityId: rec.id,
        action: 'exceptional_work_requested',
        newState: { requestedForDate, status: rec.status },
        reason,
        visibility: 'shared',
      });
      return rec;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ exceptionalRequest: item });
  });

  router.post('/exceptional-work/:id/decide', (req: Request, res: Response) => {
    const actor = getActor(req);
    const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
    const note = String(req.body?.note ?? '').trim();
    if (decision === 'rejected' && !note) return res.status(400).json({ error: 'يجب تسجيل سبب الرفض.' });

    const updated = store.mutate((state) => {
      const ex = state.exceptionalRequests.find((r) => r.id === req.params.id);
      if (!ex) throw new Error('الطلب الاستثنائي غير موجود.');
      const now = new Date().toISOString();

      if (ex.status === 'pending_fouda') {
        if (!hasRole(actor, 'project_manager')) {
          throw new Error('FORBIDDEN: يراجع الطلب الاستثنائي أولاً بمعرفة محمد فودة.');
        }
        ex.foudaDecision = decision;
        ex.foudaDecidedBy = actor.id;
        ex.foudaDecidedAt = now;
        ex.foudaNote = note || null;
        ex.status = decision === 'approved' ? 'pending_walid' : 'rejected';
      } else if (ex.status === 'pending_walid') {
        if (!isGmAdmin(actor)) {
          throw new Error('FORBIDDEN: الموافقة النهائية على العمل الاستثنائي متاحة لوليد فقط بعد مراجعة فودة.');
        }
        ex.walidDecision = decision;
        ex.walidDecidedBy = actor.id;
        ex.walidDecidedAt = now;
        ex.walidNote = note || null;
        ex.status = decision === 'approved' ? 'approved' : 'rejected';

        // Final decision supersedes prior conflicting requests on same date/topic (§5)
        for (const prior of state.exceptionalRequests) {
          if (
            prior.id !== ex.id &&
            prior.requestedForDate === ex.requestedForDate &&
            prior.topicCode === ex.topicCode &&
            prior.status !== 'superseded'
          ) {
            prior.status = 'superseded';
          }
        }
      } else {
        throw new Error('تم اتخاذ القرار النهائي لهذا الطلب مسبقًا.');
      }

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'exceptional_work',
        entityId: ex.id,
        action: `exceptional_work_${decision}`,
        newState: { status: ex.status },
        reason: note || null,
        visibility: 'shared',
      });
      return ex;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ exceptionalRequest: updated });
  });
}
