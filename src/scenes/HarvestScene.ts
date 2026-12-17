import Phaser from 'phaser';
import { gameContext } from '../game/context';
import { isAnswerCorrect } from '../systems/AnswerCheck';
import { RULES } from '../systems/rules';
import type { FarmStore } from '../systems/FarmStore';
import { C, HEX, label, makeButton, panel } from '../ui/theme';
import { answerInput } from '../ui/answerInput';

interface HarvestData {
  plotIndex: number;
}

/**
 * HarvestScene — the 3-question harvest quiz (request §一 step 4, §二 day 7).
 *
 * A wrong answer doesn't fail the student: it becomes "the last gate's bug", and once it
 * has been retyped correctly the quiz carries on and harvests. That is how the story's
 * day 7 plays out, so it is the rule here too.
 */
export class HarvestScene extends Phaser.Scene {
  private store!: FarmStore;
  private plotIndex = 0;
  private total = RULES.harvestQuizLength;
  private step = 0;
  private correct = 0;
  private correctionMode = false;
  private current!: { question: string; answer: string; accepts: string[]; tip?: string; topic: string };
  private typed = '';
  private entryText!: Phaser.GameObjects.Text;
  private questionText!: Phaser.GameObjects.Text;
  private feedback!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Text;
  private done = false;
  private variantCursor = 0;

  constructor() {
    super('Harvest');
  }

  init(data: HarvestData): void {
    this.plotIndex = data?.plotIndex ?? 0;
    this.step = 0;
    this.correct = 0;
    this.correctionMode = false;
    this.done = false;
    this.variantCursor = 0;
  }

  create(): void {
    this.store = gameContext.store;
    const plot = this.store.plotAt(this.plotIndex);
    if (!plot) {
      gameContext.backToFarm();
      return;
    }
    this.add.rectangle(400, 300, 800, 600, C.grass, 1);
    const g = this.add.graphics();
    g.fillStyle(C.gold, 0.18);
    g.fillRect(0, 0, 800, 70);

    label(this, 400, 34, '收获小测 · 3 题', 22, C.cream, { fontStyle: 'bold' }).setOrigin(0.5);
    panel(this, 70, 80, 660, 160);
    this.progress = label(this, 92, 100, '', 16, C.inkSoft);
    this.questionText = label(this, 400, 160, '', 30, C.ink, { fontStyle: 'bold', align: 'center', wordWrap: { width: 600 } }).setOrigin(0.5);

    panel(this, 170, 262, 460, 74);
    this.entryText = label(this, 400, 299, '', 32, C.ink, { fontStyle: 'bold' }).setOrigin(0.5);
    this.feedback = label(this, 400, 360, '', 18, C.inkSoft, { align: 'center', wordWrap: { width: 660 } }).setOrigin(0.5);

    this.buildKeypad();
    makeButton(this, 92, 566, 140, 44, '◂ 回农场', () => gameContext.backToFarm(), { fill: 0xfff8e9 }).container.setDepth(20);
    makeButton(this, 640, 566, 200, 44, '提交', () => this.submit(), { fill: 0xd8f0d4 }).container.setDepth(20);

    this.input.keyboard?.on('keydown', (ev: KeyboardEvent) => this.onKey(ev));
    answerInput.open({
      id: `harvest-${this.plotIndex}`,
      label: '收获小测答案',
      value: this.typed,
      inputMode: 'text',
      onChange: (value) => {
        this.typed = value;
        this.refreshEntry();
      },
      onSubmit: (value) => {
        this.typed = value;
        this.submit();
      },
      onCancel: () => gameContext.backToFarm(),
    });
    this.events.once('shutdown', () => {
      this.input.keyboard?.removeAllListeners('keydown');
      answerInput.close(`harvest-${this.plotIndex}`);
    });

    this.nextQuestion();
  }

  private buildKeypad(): void {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '/', '.', '⌫', '清空'];
    const cellW = 62;
    const cellH = 44;
    const cols = 7;
    const startX = 400 - ((cols * cellW + (cols - 1) * 8) / 2) + cellW / 2;
    keys.forEach((k, i) => {
      const x = startX + (i % cols) * (cellW + 8);
      const y = 424 + Math.floor(i / cols) * (cellH + 8);
      makeButton(this, x, y, cellW, cellH, k, () => {
        if (k === '⌫') this.typed = this.typed.slice(0, -1);
        else if (k === '清空') this.typed = '';
        else this.typed += k;
        answerInput.update(this.typed);
        this.refreshEntry();
      }, { fill: 0xfffdf5, fontSize: 20 }).container.setDepth(10);
    });
  }

  private onKey(ev: KeyboardEvent): void {
    if (document.activeElement instanceof HTMLInputElement) return;
    if (this.done) {
      if (ev.key === 'Enter') gameContext.backToFarm();
      return;
    }
    if (ev.key === 'Enter') return this.submit();
    if (ev.key === 'Backspace') {
      this.typed = this.typed.slice(0, -1);
      return this.refreshEntry();
    }
    if (/^[0-9]$/.test(ev.key) || ev.key === '/' || ev.key === '.' || ev.key === ':') {
      this.typed += ev.key;
      return this.refreshEntry();
    }
    if (ev.key === 'Escape') gameContext.backToFarm();
  }

  private refreshEntry(): void {
    this.entryText.setText(this.typed || ' ');
    answerInput.update(this.typed);
  }

  typeAnswer(text: string): void {
    this.typed = text;
    this.refreshEntry();
  }

  private nextQuestion(): void {
    const plot = this.store.plotAt(this.plotIndex);
    if (!plot) {
      gameContext.backToFarm();
      return;
    }
    const card = this.store.cardFor(plot.knowledgeId)!;
    const v = this.store.pickVariantAt(plot.knowledgeId, this.variantCursor++);
    if (!v) {
      gameContext.backToFarm();
      return;
    }
    this.current = { ...v, topic: card.topic };
    this.typed = '';
    this.refreshEntry();
    this.questionText.setText(v.question);
    this.progress.setText(
      this.correctionMode ? '最后一关 · 订正虫子' : `第 ${this.step + 1} / ${this.total} 题 · 已答对 ${this.correct}`,
    );
    this.feedback.setText(this.correctionMode ? '答对这道，虫子就飞走，然后就能收获了。' : '3 题都答对就可以收获啦。');
    this.feedback.setColor(HEX(C.inkSoft));
    gameContext.record('harvest-question', v.question);
  }

  submit(): void {
    if (this.done) return;
    const right = isAnswerCorrect(this.typed, this.current.answer, this.current.accepts);

    if (this.correctionMode) {
      if (!right) {
        this.feedback.setText(`再看看，「${this.current.answer}」是对的，再试一次。`);
        this.feedback.setColor(HEX(C.petalDark));
        this.typed = '';
        this.refreshEntry();
        return;
      }
      this.store.correctBug(this.plotIndex);
      this.correctionMode = false;
      this.step = this.total;
      this.finishQuiz();
      return;
    }

    if (right) {
      this.correct += 1;
      this.step += 1;
      gameContext.record('harvest-right', this.current.question);
      if (this.step >= this.total) {
        this.finishQuiz();
        return;
      }
      this.feedback.setText(`答对了！还剩 ${this.total - this.step} 题。`);
      this.feedback.setColor(HEX(C.greenDark));
      this.time.delayedCall(520, () => this.nextQuestion());
      return;
    }

    // Wrong: no failure state — retype it right and the quiz carries on.
    const plot = this.store.plotAt(this.plotIndex);
    if (plot) this.store.markBug(this.plotIndex);
    this.correctionMode = true;
    this.feedback.setText(`「${this.current.answer}」才是对的。把它订正一遍，虫子就会飞走。`);
    this.feedback.setColor(HEX(C.petalDark));
    this.progress.setText('最后一关 · 订正虫子');
    this.typed = '';
    this.refreshEntry();
    gameContext.record('harvest-wrong', this.current.question);
  }

  private finishQuiz(): void {
    this.done = true;
    const res = this.store.harvest(this.plotIndex);
    this.questionText.setText('收获成功！');
    this.feedback.setText(res.message);
    this.feedback.setColor(HEX(C.greenDark));
    this.progress.setText(`收获物：${this.current.topic} × 1`);
    gameContext.record('harvest', res.message);
    const b = makeButton(this, 400, 520, 220, 50, '回农场 ▸', () => gameContext.backToFarm(), { fill: 0xfff1c9, fontSize: 20 });
    b.container.setDepth(30);
  }

  get feedbackText(): string {
    return this.feedback?.text ?? '';
  }
  get question(): { question: string; answer: string; accepts: string[] } {
    return this.current;
  }
  get isDone(): boolean {
    return this.done;
  }
}
