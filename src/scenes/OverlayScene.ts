import Phaser from 'phaser';
import { gameContext, type OverlayId } from '../game/context';
import { SHOP_ITEMS } from '../data/shop';
import { KNOWLEDGE_CARDS, CARD_BY_ID } from '../data/knowledgeCards';
import { SUBJECTS, SUBJECT_BY_ID } from '../data/subjects';
import { RULES } from '../systems/rules';
import { isAnswerCorrect } from '../systems/AnswerCheck';
import { saveSystem } from '../systems/SaveSystem';
import { farmScore, levelFor } from '../systems/Progression';
import type { FarmStore } from '../systems/FarmStore';
import { C, HEX, label, makeButton, panel } from '../ui/theme';
import { answerInput } from '../ui/answerInput';
import { PROJECT_BY_ID, COMPREHENSIVE_PROJECTS } from '../../../shared/projects.ts';

interface OverlayData {
  id: OverlayId;
  projectId?: string;
}

/**
 * OverlayScene: the seed bag, the shop, the harvest album, the first-run intro and help.
 *
 * Everything a card creates is kept in `body` and destroyed on re-render. Objects stay at the
 * top level of the scene — they are NOT reparented into one container — because Phaser ranks
 * pointer hits by the camera's render list, and a Container puts only itself in that list,
 * never its children. A button nested in a container would therefore rank below the
 * full-screen click-catcher and never receive a real click.
 */
export class OverlayScene extends Phaser.Scene {
  private store!: FarmStore;
  private id: OverlayId = 'seedbag';

  /** Which card is showing (the driver reads it to prove a button really opened it). */
  get overlayId(): OverlayId {
    return this.id;
  }

  /** True while a knowledge card is on top of the seed bag (the driver clicks through it). */
  get cardVisible(): boolean {
    return this.knowledgeOpen;
  }

  private body: Phaser.GameObjects.GameObject[] = [];
  private coinText?: Phaser.GameObjects.Text;
  private chosenKnowledge: string | null = null;
  private knowledgeOpen = false;
  /** The readiness check's own state, kept across re-renders. */
  private checkQuestions: ReturnType<FarmStore['readinessCheck']> | null = null;
  private checkIndex = 0;
  private checkRight = 0;
  private checkInput = '';
  private projectId = '';
  private projectIndex = 0;
  private projectRight = 0;
  private projectInput = '';

  constructor() {
    super('Overlay');
  }

  init(data: OverlayData): void {
    this.id = data?.id ?? 'seedbag';
    this.projectId = data?.projectId ?? '';
  }

  create(): void {
    this.store = gameContext.store;
    this.body = [];
    this.chosenKnowledge = null;

    // Backdrop and the click-catcher sit at negative depth, so every card object is drawn —
    // and therefore hit-tested — above them.
    this.add.rectangle(400, 300, 800, 600, 0x2a2118, 0.45).setDepth(-2);
    const catcher = this.add.rectangle(400, 300, 800, 600, 0x000000, 0.001).setDepth(-1).setInteractive();
    catcher.on('pointerdown', () => {
      // Tapping the dimmed farm behind the card closes it — except on the intro, which the
      // player leaves with its own button so the rules are read first.
      if (this.id === 'intro') return;
      gameContext.store.markIntro();
      gameContext.backToFarm();
    });
    this.render();
  }

  /** Keep a game object so the next render can clear it. */
  private keep<T extends Phaser.GameObjects.GameObject>(obj: T): T {
    this.body.push(obj);
    return obj;
  }

  private clearBody(): void {
    for (const o of this.body) o.destroy();
    this.body = [];
    this.knowledgeOpen = false;
  }

  private render(): void {
    this.clearBody();
    this.coinText = undefined;
    this.knowledgeOpen = false;
    if (this.id === 'seedbag') this.renderSeedBag();
    else if (this.id === 'shop') this.renderShop();
    else if (this.id === 'album') this.renderAlbum();
    else if (this.id === 'intro') this.renderIntro();
    else if (this.id === 'subjects') this.renderSubjects();
    else if (this.id === 'comprehensive') this.renderComprehensive();
    else if (this.id === 'readiness') this.renderReadiness();
    else if (this.id === 'project') this.renderProject();
    else this.renderHelp();
  }

  // --- subject picker (design doc §3.3) ----------------------------------------

  /** 首页科目选择器: one card per subject, with its level, crop count and due reviews. */
  private renderSubjects(): void {
    const store = this.store;
    this.header('选择农场', `一个科目一个农场。开垦过的农场会记住自己的等级、积分和装饰。`);
    SUBJECTS.forEach((info, i) => {
      const x = 130 + (i % 2) * 300;
      const y = 175 + Math.floor(i / 2) * 150;
      const farm = store.data.farms[info.id];
      const level = farm ? store.levelOf(farm) : null;
      const crops = farm ? farm.plots.filter((p) => p).length : 0;
      const due = farm ? store.dueCountFor(farm) : 0;
      this.keep(panel(this, x, y, 280, 130, 0xfffdf7));
      // A swatch of this farm's own field colour, so the choice is visible before entering.
      const sw = this.add.graphics();
      sw.fillStyle(info.ground, 1);
      sw.fillRoundedRect(x + 234, y + 18, 26, 26, 8);
      sw.lineStyle(2, info.groundDark, 1);
      sw.strokeRoundedRect(x + 234, y + 18, 26, 26, 8);
      sw.fillStyle(info.petal, 1);
      sw.fillCircle(x + 247, y + 31, 5);
      this.keep(sw);
      this.keep(label(this, x + 20, y + 22, info.farmName, 21, info.accent, { fontStyle: 'bold' }));
      this.keep(
        label(
          this,
          x + 20,
          y + 52,
          farm ? `Lv.${level!.level}${level!.level >= 12 ? ' · 丰收徽章' : ''} · 作物 ${crops} 个 · 待浇水 ${due}` : `未开垦 · ${info.flavour}`,
          15,
          farm ? C.inkSoft : 0xa89a86,
        ),
      );
      const b = makeButton(
        this,
        x + 140,
        y + 100,
        200,
        38,
        farm ? '进入' : '开垦新农场',
        () => {
          const res = farm ? this.store.enter(info.id) : this.store.cultivate(info.id);
          gameContext.record('subject', res.message);
          gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
          gameContext.backToFarm();
        },
        { fill: farm ? 0xd8f0d4 : 0xfff1c9, fontSize: 16 },
      );
      this.keep(b.container);
    });

    // The comprehensive farm's entrance is always visible (§5.5): a translucent preview while
    // locked, never hidden and never mysterious.
    const gate = this.store.readiness;
    const entry = makeButton(this, 400, 470, 320, 46, gate.unlocked ? '综合农场 ▸' : '综合农场（准备度预览）', () => {
      gameContext.openOverlay('comprehensive');
    }, { fill: gate.unlocked ? 0xffffff : 0xece6dc, fontSize: 17 });
    this.keep(entry.container);
    this.closeButton(400, 528, '回到农场');
  }

  // --- comprehensive farm readiness (design doc §5) ----------------------------

  /**
   * The readiness panel: each condition on its own line with its current value, then the plain
   * "还差什么" list. §5.5 asks for the gap to be readable, so nothing is a bare lock icon.
   */
  private renderComprehensive(): void {
    const gate = this.store.readiness;
    if (gate.unlocked) {
      this.renderComprehensivePlaza();
      return;
    }
    const total = gate.subjects.reduce((n, s) => n + s.harvested, 0);
    this.header(
      '综合农场 · 准备度',
      gate.unlocked
        ? `已经开启：${total} 个知识点来自 ${gate.subjects.length} 门科目。`
        : '这里的项目会同时用到两门以上科目的知识。达到下面的准备度，再请家长确认。',
    );
    let y = 150;
    const line = (text: string, colour: number, size = 16) => {
      this.keep(label(this, 130, y, text, size, colour, { wordWrap: { width: 540 } }));
      y += 27;
    };

    // Per subject: level, harvested knowledge points and retention (§5.3).
    if (gate.subjects.length === 0) line('还没有开垦任何农场。', C.petalDark);
    for (const s of gate.subjects) {
      const name = SUBJECT_BY_ID[s.subject]?.name ?? s.subject;
      const ret = s.retention === null ? `保持率记录不足（需 ${RULES.retentionWindow} 次）` : `保持率 ${Math.round(s.retention * 100)}%`;
      line(`${s.ok ? '✓' : '·'} ${name}农场：Lv.${s.level} · 收获 ${s.harvested} 个 · ${ret}`, s.ok ? C.greenDark : C.ink);
      if (s.missing.length) line(`   还差：${s.missing.join('，')}`, 0xa86a2c, 15);
    }

    line('', C.ink, 6);
    line(
      `准备度检查：${gate.checkPassed ? '已通过' : '未通过'}（最好成绩 ${gate.checkScore}，需 ≥ ${Math.round(RULES.unlockCheckPass * 100)}%）` +
        ` · 家长确认：${gate.parentConfirmed ? '已确认' : '未确认'}`,
      gate.checkPassed && gate.parentConfirmed ? C.greenDark : C.ink,
    );

    // Buttons: take the check when the subject side is met. Approval happens on the parent page.
    const canCheck = !!gate.path;
    const checkBtn = makeButton(this, 230, 452, 200, 42, gate.checkPassed ? '再做一次检查' : '做准备度检查', () => {
      gameContext.openOverlay('readiness');
    }, { fill: canCheck ? 0xfff1c9 : 0xf0e8da, fontSize: 16 });
    checkBtn.setEnabled(canCheck);
    this.keep(checkBtn.container);

    const parentNote = makeButton(this, 470, 452, 220, 42, '请家长在仪表盘确认', () => {}, { fill: 0xf0e8da, fontSize: 15 });
    parentNote.setEnabled(false);
    this.keep(parentNote.container);

    // The whole "还差什么" list, so the student knows what to do next.
    gate.missing.slice(0, 5).forEach((m, i) => {
      this.keep(label(this, 130, 496 + i * 18, `· ${m}`, 13, 0xa86a2c, { wordWrap: { width: 540 } }));
    });

    this.closeButton(400, 566, '关闭');
  }

  private renderComprehensivePlaza(): void {
    const totalScore = this.store.farms.reduce((sum, farm) => sum + farmScore(farm, this.store.data.cards), 0);
    const level = levelFor(totalScore);
    const points = this.store.data.comprehensive.points ?? 0;
    const badges = this.store.data.earnedBadges ?? [];
    this.header(
      `综合农场 · Lv.${level.level}`,
      `中心广场：${this.store.farms.length} 门科目 · 综合积分 ${points} · 徽章 ${badges.length} 个`,
    );

    // Subject badge pillar.
    this.store.farms.forEach((farm, i) => {
      const info = SUBJECT_BY_ID[farm.subject];
      const lv = this.store.levelOf(farm).level;
      const x = 150 + i * 150;
      this.keep(panel(this, x, 160, 136, 70, 0xfffdf7));
      this.keep(label(this, x + 68, 178, `${info?.name ?? farm.subject} Lv.${lv}`, 15, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
      this.keep(label(this, x + 68, 203, lv >= 12 ? '丰收徽章' : `收获 ${this.store.harvestedOf(farm)} 个`, 13, lv >= 12 ? C.goldDark : C.inkSoft).setOrigin(0.5));
    });

    COMPREHENSIVE_PROJECTS.forEach((project, i) => {
      const progress = this.store.projectProgress(project.id);
      const y = 248 + i * 82;
      this.keep(panel(this, 120, y, 560, 70, progress.status === 'completed' ? 0xe9f4dc : 0xfffdf7));
      this.keep(label(this, 144, y + 12, project.title, 18, C.ink, { fontStyle: 'bold' }));
      this.keep(label(this, 144, y + 37, project.subtitle, 13, C.inkSoft, { wordWrap: { width: 360 } }));
      const b = makeButton(this, 590, y + 35, 150, 36, progress.status === 'completed' ? '再练一次' : '开始项目', () => {
        this.projectId = project.id;
        this.projectIndex = 0;
        this.projectRight = 0;
        this.projectInput = '';
        gameContext.openOverlay('project', { projectId: project.id });
      }, { fill: progress.status === 'completed' ? 0xd8f0d4 : 0xfff1c9, fontSize: 14 });
      this.keep(b.container);
    });

    const showcase = [...badges, ...(this.store.data.comprehensive.decorations ?? [])];
    this.keep(
      label(
        this,
        130,
        426,
        showcase.length ? `成果展示台：${showcase.length} 件展品` : '成果展示台：完成项目后会放进徽章和装饰。',
        15,
        C.inkSoft,
      ),
    );
    this.closeButton(400, 508, '回到农场');
  }

  private renderProject(): void {
    const project = PROJECT_BY_ID[this.projectId];
    if (!project) {
      this.closeButton(400, 520);
      return;
    }
    const step = project.steps[this.projectIndex];
    if (!step) {
      const res = this.store.submitProject(project.id, this.projectRight);
      gameContext.record('project', res.message);
      gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
      answerInput.close(`project-${project.id}`);
      gameContext.openOverlay('comprehensive');
      return;
    }
    this.header(
      `${project.title} · ${this.projectIndex + 1} / ${project.steps.length}`,
      '这是跨学科项目：题目来自两门科目的已学内容，答错也可以重试。',
    );
    const info = SUBJECT_BY_ID[step.subject];
    this.keep(label(this, 400, 150, `${info?.name ?? step.subject} · 已答对 ${this.projectRight} 题`, 15, C.inkSoft).setOrigin(0.5));
    this.keep(label(this, 400, 210, step.prompt, 26, C.ink, { align: 'center', wordWrap: { width: 540 }, fontStyle: 'bold' }).setOrigin(0.5));
    this.keep(panel(this, 220, 270, 360, 54, 0xfffdf7));
    this.keep(label(this, 400, 297, this.projectInput || '在下方输入答案', this.projectInput ? 24 : 17, this.projectInput ? C.ink : 0xb0a291, { fontStyle: 'bold' }).setOrigin(0.5));
    const submit = makeButton(this, 400, 380, 180, 44, '提交 ▸', () => this.submitProjectStep(), { fill: 0xd8f0d4, fontSize: 18 });
    this.keep(submit.container);
    const back = makeButton(this, 400, 446, 180, 40, '退出项目', () => {
      answerInput.close(`project-${project.id}`);
      gameContext.openOverlay('comprehensive');
    }, { fill: 0xfff8e9, fontSize: 15 });
    this.keep(back.container);
    answerInput.open({
      id: `project-${project.id}`,
      label: project.title,
      value: this.projectInput,
      placeholder: step.prompt,
      inputMode: 'text',
      onChange: (value) => {
        this.projectInput = value;
        this.render();
      },
      onSubmit: (value) => {
        this.projectInput = value;
        this.submitProjectStep();
      },
      onCancel: () => gameContext.openOverlay('comprehensive'),
    });
    this.events.once('shutdown', () => answerInput.close(`project-${project.id}`));
  }

  private submitProjectStep(): void {
    const project = PROJECT_BY_ID[this.projectId];
    const step = project?.steps[this.projectIndex];
    if (!project || !step) return;
    if (isAnswerCorrect(this.projectInput, step.answer, step.accepts)) this.projectRight += 1;
    this.projectIndex += 1;
    this.projectInput = '';
    answerInput.update('');
    this.render();
  }

  // --- the readiness check (design doc §5.3 step 3) ----------------------------

  /**
   * Five mixed questions from knowledge the student has already harvested, answered with the
   * on-screen keypad. It is graded, never punitive: a fail says how many were needed and
   * invites another try, and the best score is kept.
   */
  private renderReadiness(): void {
    const store = this.store;
    if (!this.checkQuestions) this.checkQuestions = store.readinessCheck();
    const q = this.checkQuestions[this.checkIndex];
    this.header(`准备度检查 ${this.checkIndex + 1} / ${this.checkQuestions.length}`, '题目都来自你已经收获过的知识点，答错也能再来一次。');
    if (!q) {
      this.closeButton(400, 520);
      return;
    }
    const info = SUBJECT_BY_ID[q.subject];
    this.keep(label(this, 400, 150, `${info?.name ?? q.subject} · ${this.checkRight} 题答对`, 15, C.inkSoft).setOrigin(0.5));
    this.keep(label(this, 400, 200, q.question, 26, C.ink, { align: 'center', wordWrap: { width: 520 }, fontStyle: 'bold' }).setOrigin(0.5));

    this.keep(panel(this, 220, 246, 360, 54, 0xfffdf7));
    this.keep(label(this, 400, 273, this.checkInput || '在这里输入答案', this.checkInput ? 26 : 18, this.checkInput ? C.ink : 0xb0a291, { fontStyle: 'bold' }).setOrigin(0.5));

    const keys = ['7', '8', '9', '/', '4', '5', '6', '.', '1', '2', '3', '0'];
    keys.forEach((k, i) => {
      const x = 250 + (i % 4) * 100;
      const y = 330 + Math.floor(i / 4) * 54;
      const b = makeButton(this, x, y, 84, 42, k, () => {
        this.checkInput += k;
        answerInput.update(this.checkInput);
        this.render();
      }, { fill: 0xfff8e9, fontSize: 20 });
      this.keep(b.container);
    });
    const del = makeButton(this, 250, 492, 84, 42, '退格', () => {
      this.checkInput = this.checkInput.slice(0, -1);
      answerInput.update(this.checkInput);
      this.render();
    }, { fill: 0xf0e8da, fontSize: 15 });
    this.keep(del.container);
    const submit = makeButton(this, 400, 492, 180, 42, '提交 ▸', () => {
      this.submitReadinessAnswer();
    }, { fill: 0xd8f0d4, fontSize: 18 });
    this.keep(submit.container);
    const cancel = makeButton(this, 560, 492, 90, 42, '退出', () => this.exitReadiness(), { fill: 0xfff8e9, fontSize: 15 });
    this.keep(cancel.container);
    answerInput.open({
      id: 'readiness-answer',
      label: `准备度检查 ${this.checkIndex + 1} / ${this.checkQuestions.length}`,
      value: this.checkInput,
      placeholder: q.question,
      inputMode: 'text',
      onChange: (value) => {
        this.checkInput = value;
        this.render();
      },
      onSubmit: (value) => {
        this.checkInput = value;
        this.submitReadinessAnswer();
      },
      onCancel: () => this.exitReadiness(),
    });
    this.events.once('shutdown', () => answerInput.close('readiness-answer'));
  }

  private exitReadiness(): void {
    this.checkQuestions = null;
    this.checkIndex = 0;
    this.checkRight = 0;
    this.checkInput = '';
    answerInput.close('readiness-answer');
    gameContext.openOverlay('comprehensive');
  }

  private submitReadinessAnswer(): void {
    const q = this.checkQuestions?.[this.checkIndex];
    if (!q) return;
    const right = isAnswerCorrect(this.checkInput, q.answer, q.accepts);
    if (right) this.checkRight += 1;
    this.checkIndex += 1;
    this.checkInput = '';
    answerInput.update('');
    if (this.checkIndex >= this.checkQuestions!.length) {
      const res = this.store.submitReadinessCheck(this.checkRight, this.checkQuestions!.length);
      gameContext.record('readiness', res.message);
      gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
      this.checkQuestions = null;
      this.checkIndex = 0;
      this.checkRight = 0;
      answerInput.close('readiness-answer');
      gameContext.openOverlay('comprehensive');
      return;
    }
    this.render();
  }

  private closeButton(x = 400, y = 520, text = '关闭'): void {
    const b = makeButton(this, x, y, 150, 44, text, () => {
      gameContext.store.markIntro();
      gameContext.backToFarm();
    }, { fill: 0xfff8e9 });
    this.keep(b.container);
  }

  private header(title: string, sub: string): void {
    this.keep(panel(this, 80, 44, 640, 470));
    const t = label(this, 400, 76, title, 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5);
    const s = label(this, 400, 110, sub, 16, C.inkSoft, { align: 'center', wordWrap: { width: 580 } }).setOrigin(0.5);
    this.keep(t);
    this.keep(s);
  }

  // --- seed bag ----------------------------------------------------------------

  private renderSeedBag(): void {
    const d = this.store.data;
    const farmNow = this.store.farm;
    this.header('种子袋', `你有 ${farmNow.seeds} 颗种子。选一个知识点，看一张知识卡片，然后把它种到空地里。`);
    this.coinText = this.keep(label(this, 690, 76, `积分 ${farmNow.coins}`, 18, C.goldDark, { fontStyle: 'bold' }).setOrigin(1, 0.5));

    if (farmNow.seeds <= 0) {
      this.keep(label(this, 400, 150, '种子用完了：收获一个作物能再得到 1 颗，或者到小商店买一颗。', 18, C.petalDark, { align: 'center' }).setOrigin(0.5));
      this.closeButton();
      return;
    }

    const planted = new Set(farmNow.plots.filter((p) => p).map((p) => p!.knowledgeId));
    const list = KNOWLEDGE_CARDS.map((c, i) => ({ c, i })).filter(({ c }) => !planted.has(c.id));
    if (list.length === 0) {
      this.keep(label(this, 400, 300, '所有知识点都种在地里了，等它们长吧。', 20, C.inkSoft).setOrigin(0.5));
      this.closeButton();
      return;
    }

    const cols = 2;
    const rowsVisible = 6;
    list.slice(0, rowsVisible * cols).forEach(({ c }, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = 140 + col * 300;
      const y = 160 + row * 52;
      const b = makeButton(this, x + 130, y, 280, 44, `${c.topic}  ·  ${'★'.repeat(c.difficulty)}`, () => this.showKnowledgeCard(c.id), {
        fill: this.chosenKnowledge === c.id ? 0xd8f0d4 : 0xfffdf5,
        fontSize: 17,
      });
      this.keep(b.container);
    });

    this.keep(label(this, 400, 486, '知识点种下后要「明天」复习一次才会发芽。', 15, C.inkSoft).setOrigin(0.5));
    this.closeButton(400, 548);
  }

  /** The knowledge card: one short idea and a worked example before the seed goes in. */
  private showKnowledgeCard(knowledgeId: string): void {
    const card = CARD_BY_ID[knowledgeId];
    const plots = this.store.farm.plots;
    const empty = plots.findIndex((p) => p === null);
    this.clearBody();
    this.knowledgeOpen = true;

    this.keep(panel(this, 110, 44, 580, 470));
    this.keep(label(this, 400, 80, card.topic, 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    this.keep(label(this, 400, 112, `难度 ${'★'.repeat(card.difficulty)}`, 16, C.goldDark).setOrigin(0.5));
    this.keep(panel(this, 140, 140, 520, 100));
    this.keep(label(this, 400, 190, card.idea, 20, C.ink, { align: 'center', wordWrap: { width: 470 } }).setOrigin(0.5));
    this.keep(panel(this, 140, 254, 520, 96));
    this.keep(label(this, 400, 302, card.example, 18, C.inkSoft, { align: 'center', wordWrap: { width: 470 } }).setOrigin(0.5));

    const where = empty >= 0 ? `种到第 ${empty + 1} 块地` : '地里满了';
    const plant = makeButton(this, 400, 400, 260, 52, where, () => {
      if (empty < 0) {
        gameContext.backToFarm();
        gameContext.scene<Phaser.Scene>('Farm')?.scene.restart();
        return;
      }
      const res = this.store.plant(empty, knowledgeId);
      gameContext.record('plant', res.message);
      gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
      gameContext.backToFarm();
    }, { fill: 0xd8f0d4, fontSize: 20 });
    const back = makeButton(this, 400, 470, 180, 44, '换一个知识点', () => this.render(), { fill: 0xfff8e9 });
    this.keep(plant.container);
    this.keep(back.container);
  }

  // --- shop --------------------------------------------------------------------

  private renderShop(): void {
    const d = this.store.data;
    const farmNow = this.store.farm;
    this.header('小商店', `收获作物得到积分，积分可以买种子，也可以装扮农场。你现在有 ${farmNow.coins} 积分。`);
    SHOP_ITEMS.forEach((item, i) => {
      const y = 162 + i * 68;
      const isSeed = item.kind === 'seed';
      const owned = isSeed ? farmNow.seeds : this.store.decorationCount(item.id);
      const full = !isSeed && owned >= item.limit;
      const affordable = farmNow.coins >= item.price;
      this.keep(panel(this, 120, y - 26, 560, 60));
      this.keep(label(this, 144, y - 12, item.name, 19, C.ink, { fontStyle: 'bold' }));
      this.keep(label(this, 144, y + 10, item.blurb, 14, C.inkSoft));
      this.keep(label(this, 500, y - 8, `${item.price} 积分`, 18, C.goldDark, { fontStyle: 'bold' }).setOrigin(1, 0.5));
      this.keep(label(this, 500, y + 12, isSeed ? `种子袋 ${owned} 颗` : `已有 ${owned} / ${item.limit}`, 13, C.inkSoft).setOrigin(1, 0.5));
      const buy = makeButton(this, 610, y, 96, 42, full ? '摆满了' : '购买', () => {
        const res = this.store.buy(item.id);
        gameContext.record('buy', res.message);
        gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
        this.render();
      }, { fill: affordable && !full ? 0xfff1c9 : 0xf0e8da, fontSize: 17 });
      buy.setEnabled(affordable && !full);
      this.keep(buy.container);
    });
    this.closeButton(400, 548);
  }

  // --- album -------------------------------------------------------------------

  private renderAlbum(): void {
    const d = this.store.data;
    const farmNow = this.store.farm;
    const total = Object.values(farmNow.harvests).reduce((a, b) => a + b, 0);
    this.header('作物图鉴', `已经收获 ${total} 个作物。每个知识点收获过就会记在这里。`);
    KNOWLEDGE_CARDS.slice(0, 12).forEach((c, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 150 + col * 190;
      const y = 160 + row * 96;
      const got = farmNow.harvests[c.id] ?? 0;
      this.keep(panel(this, x - 82, y - 34, 164, 76));
      this.keep(label(this, x, y - 16, c.topic, 15, got > 0 ? C.ink : 0xb0a291, { align: 'center', wordWrap: { width: 150 } }).setOrigin(0.5));
      this.keep(label(this, x, y + 14, got > 0 ? `收获 × ${got}` : '还没收获', 14, got > 0 ? C.greenDark : 0xb0a291).setOrigin(0.5));
    });
    this.closeButton(400, 548);
  }

  // --- intro -------------------------------------------------------------------

  private renderIntro(): void {
    this.keep(panel(this, 90, 60, 620, 440));
    this.keep(label(this, 400, 100, '欢迎来到你的小农场', 28, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    const lines = [
      '1. 点「种子袋」，选一个知识点，看完知识卡片就种下去。',
      '2. 种下的第二天，作物头上会有水滴：点它答一道题，答对就长高。',
      '   （真实的日子里，第二天打开就会有水滴。）',
      '3. 长了三次、成熟以后，点头上的金色光环，做 3 道小测就能收获。',
      '4. 收获得到 50 积分，用积分在「小商店」买栅栏、花坛、路灯和动物窝。',
      '',
      '答错也不要紧：作物永远不会死，只会停一下，订正后小虫就飞走了。',
      '想快点看到后面几天，就按「睡觉 ▸ 明天」。',
    ];
    lines.forEach((line, i) => {
      this.keep(label(this, 130, 150 + i * 30, line, i === 0 ? 18 : 17, i === lines.length - 1 || i === lines.length - 2 ? C.greenDark : C.ink, {
        wordWrap: { width: 540 },
      }));
    });
    const start = makeButton(this, 400, 460, 220, 50, '开始种地 ▸', () => {
      this.store.markIntro();
      gameContext.backToFarm();
      gameContext.openOverlay('seedbag');
    }, { fill: 0xd8f0d4, fontSize: 20 });
    this.keep(start.container);
  }

  // --- help --------------------------------------------------------------------

  private renderHelp(): void {
    this.keep(panel(this, 80, 44, 640, 470));
    this.keep(label(this, 400, 78, '怎么玩 · 设置', 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    const rows = [
      '走路：方向键 / W A S D，或点地块让小人自己走过去',
      '互动：空格 或 E（浇水、订正、收获）',
      '答题：屏幕上的数字键，或直接用键盘打；回车提交',
      `种子：种一次用 1 颗，收获再得 1 颗（现在 ${this.store.farm.seeds} 颗）`,
      `间隔复习：答对 1 天 → 3 天 → 间隔 × ease；模糊 ×1.3；忘记回到 1 天`,
      `ease 从 ${RULES.easeStart} 起，最低 ${RULES.easeMin}，最高 ${RULES.easeMax}`,
      this.store.readOnly
        ? '存档：当前离线，只能查看已缓存内容。'
        : this.store.actionSink
          ? '存档：进度会同步到家长账号，同时保留本机缓存。'
          : saveSystem.persistent
            ? '存档：存在这台设备的浏览器里，关掉再打开还在。'
            : '存档：这个浏览器不让保存，本次进度不会保存。',
    ];
    rows.forEach((r, i) => {
      this.keep(label(this, 120, 126 + i * 34, r, 17, C.inkSoft, { wordWrap: { width: 560 } }));
    });

    if (!this.store.actionSink && !this.store.readOnly) {
      const reset = makeButton(this, 260, 460, 200, 44, '重新开始（清空存档）', () => {
        saveSystem.clear();
        gameContext.bootFresh();
        gameContext.backToFarm();
        gameContext.scene<Phaser.Scene>('Farm')?.scene.restart();
      }, { fill: 0xfde8e4, fontSize: 15 });
      this.keep(reset.container);
      this.closeButton(520, 460);
    } else {
      this.closeButton(400, 460);
    }
    this.keep(label(this, 400, 508, '学生数据保存在家长账号下；离线时只读，不排队写入。', 14, 0xa89a86).setOrigin(0.5));
  }
}
