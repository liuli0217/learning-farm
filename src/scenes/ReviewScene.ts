import Phaser from 'phaser';
import { gameContext } from '../game/context';
import { isAnswerCorrect, normalizeAnswer } from '../systems/AnswerCheck';
import { RULES } from '../systems/rules';
import type { FarmStore } from '../systems/FarmStore';
import { C, FONT, HEX, label, makeButton, panel } from '../ui/theme';
import type { Quality } from '../systems/types';
import { answerInput } from '../ui/answerInput';

interface ReviewData {
  plotIndex: number;
  kind: 'water' | 'correction';
}

interface Question {
  index: number;
  question: string;
  answer: string;
  accepts: string[];
  tip?: string;
}

/**
 * ReviewScene — one question. It is used both for a due watering and for correcting a
 * mistake, so the rule "a bug goes away once you retype it right" lives in one place.
 *
 * Grading (request §三): wrong → forgot; right but a hint was used or the answer took
 * longer than RULES.hesitationMs → hard; otherwise good.
 */
export class ReviewScene extends Phaser.Scene {
  private store!: FarmStore;
  private plotIndex = 0;
  private kind: 'water' | 'correction' = 'water';
  private question!: Question;
  private typed = '';
  private startedAt = 0;
  private usedHint = false;
  private attempts = 0;
  private entryText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private feedback!: Phaser.GameObjects.Text;
  private questionText!: Phaser.GameObjects.Text;
  private topicText!: Phaser.GameObjects.Text;
  private done = false;
  private startedAtWall = 0;

  constructor() {
    super('Review');
  }

  init(data: ReviewData): void {
    this.plotIndex = data?.plotIndex ?? 0;
    this.kind = data?.kind ?? 'water';
  }

  create(): void {
    this.store = gameContext.store;
    const plot = this.store.plotAt(this.plotIndex);
    if (!plot) {
      gameContext.backToFarm();
      return;
    }
    const card = this.store.cardFor(plot.knowledgeId)!;
    this.question = this.store.pickVariant(plot.knowledgeId)!;
    this.typed = '';
    this.attempts = 0;
    this.usedHint = false;
    this.done = false;
    this.startedAt = this.time.now;
    this.startedAtWall = performance.now();

    this.add.rectangle(400, 300, 800, 600, C.grass, 1);
    const g = this.add.graphics();
    g.fillStyle(C.grassDark, 0.25);
    g.fillRect(0, 0, 800, 60);

    this.topicText = label(this, 400, 34, `${card.topic} · 浇水复习`, 20, C.cream, { fontStyle: 'bold' }).setOrigin(0.5);
    panel(this, 70, 70, 660, 180);
    this.questionText = label(this, 400, 130, this.question.question, 34, C.ink, { fontStyle: 'bold', align: 'center', wordWrap: { width: 600 } }).setOrigin(0.5);
    this.hintText = label(this, 400, 205, '只填答案，例如 3/5 或 0.6', 16, C.inkSoft, { align: 'center', wordWrap: { width: 600 } }).setOrigin(0.5);

    // Answer box.
    panel(this, 170, 270, 460, 76);
    this.entryText = label(this, 400, 308, '', 34, C.ink, { fontStyle: 'bold' }).setOrigin(0.5);

    this.feedback = label(this, 400, 372, '', 20, C.inkSoft, { align: 'center', wordWrap: { width: 660 } }).setOrigin(0.5);

    this.buildKeypad();
    makeButton(this, 92, 566, 140, 44, '◂ 回农场', () => this.leave(false), { fill: 0xfff8e9 }).container.setDepth(20);
    makeButton(this, 250, 566, 134, 44, '看提示', () => this.showHint(), { fill: 0xfff3d8 }).container.setDepth(20);
    makeButton(this, 640, 566, 200, 44, '提交答案', () => this.submit(), { fill: 0xd8f0d4 }).container.setDepth(20);

    this.input.keyboard?.on('keydown', (ev: KeyboardEvent) => this.onKey(ev));
    answerInput.open({
      id: `review-${this.plotIndex}-${this.kind}`,
      label: this.kind === 'correction' ? '订正答案' : '浇水答案',
      value: this.typed,
      placeholder: this.question.question,
      inputMode: 'text',
      onChange: (value) => {
        this.typed = value;
        this.refreshEntry();
      },
      onSubmit: (value) => {
        this.typed = value;
        this.submit();
      },
      onCancel: () => this.leave(false),
    });
    this.events.once('shutdown', () => {
      this.input.keyboard?.removeAllListeners('keydown');
      answerInput.close(`review-${this.plotIndex}-${this.kind}`);
    });
    this.refreshEntry();
    gameContext.record('review-open', `${card.topic}：${this.question.question}`);
  }

  private buildKeypad(): void {
    const keys: { t: string; w?: number }[] = [
      { t: '1' }, { t: '2' }, { t: '3' }, { t: '4' }, { t: '5' },
      { t: '6' }, { t: '7' }, { t: '8' }, { t: '9' }, { t: '0' },
      { t: '/' }, { t: '.' }, { t: '⌫' }, { t: '清空' },
    ];
    const cellW = 62;
    const cellH = 44;
    const cols = 7;
    const startX = 400 - ((cols * cellW + (cols - 1) * 8) / 2) + cellW / 2;
    keys.forEach((k, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = startX + col * (cellW + 8);
      const y = 430 + row * (cellH + 8);
      const b = makeButton(this, x, y, cellW, cellH, k.t, () => {
        if (k.t === '⌫') this.typed = this.typed.slice(0, -1);
        else if (k.t === '清空') this.typed = '';
        else this.typed += k.t;
        answerInput.update(this.typed);
        this.refreshEntry();
      }, { fill: 0xfffdf5, fontSize: 20 });
      b.container.setDepth(10);
    });
  }

  private onKey(ev: KeyboardEvent): void {
    if (document.activeElement instanceof HTMLInputElement) return;
    if (this.done) {
      if (ev.key === 'Enter') this.leave(true);
      return;
    }
    if (ev.key === 'Enter') {
      this.submit();
      return;
    }
    if (ev.key === 'Backspace') {
      this.typed = this.typed.slice(0, -1);
      this.refreshEntry();
      return;
    }
    if (/^[0-9]$/.test(ev.key) || ev.key === '/' || ev.key === '.' || ev.key === ':') {
      this.typed += ev.key;
      this.refreshEntry();
    }
    if (ev.key === 'Escape') this.leave(false);
  }

  private refreshEntry(): void {
    this.entryText.setText(this.typed || ' ');
    answerInput.update(this.typed);
  }

  private showHint(): void {
    this.usedHint = true;
    this.hintText.setText(this.question.tip ? `提示：${this.question.tip}` : '提示：把答案写成最简的分数或小数。');
    this.hintText.setColor(HEX(C.waterDark));
    gameContext.record('hint', 'used');
  }

  /** Public so --self-test can answer exactly like a student typing. */
  typeAnswer(text: string): void {
    this.typed = text;
    this.refreshEntry();
  }

  submit(): void {
    if (this.done) return;
    const right = isAnswerCorrect(this.typed, this.question.answer, this.question.accepts);
    const seconds = (performance.now() - this.startedAtWall) / 1000;
    const slow = (performance.now() - this.startedAtWall) > RULES.hesitationMs;

    if (!right) {
      this.attempts += 1;
      if (this.kind === 'correction') {
        this.feedback.setText(`还不对。「${this.question.answer}」再试一次，虫子还在叶子上。`);
        this.feedback.setColor(HEX(C.petalDark));
        this.typed = '';
        this.refreshEntry();
        gameContext.record('wrong', this.typed || '(empty)');
        return;
      }
      // First water attempt, wrong: grade it forgot and show the bug + explanation.
      this.finish('forgot', `没关系，「${this.question.answer}」是对的。叶子上来了一只小虫，把它订正掉就好。`);
      return;
    }

    if (this.kind === 'correction') {
      this.store.correctBug(this.plotIndex);
      this.done = true;
      this.feedback.setText('订正成功，小虫飞走了！作物还是好好长着。');
      this.feedback.setColor(HEX(C.greenDark));
      gameContext.record('corrected', 'bug cleared');
      this.time.delayedCall(900, () => this.leave(true));
      return;
    }

    const quality: Quality = this.usedHint || slow ? 'hard' : 'good';
    const why = this.usedHint ? '看过提示' : slow ? `想了 ${seconds.toFixed(0)} 秒` : `用了 ${seconds.toFixed(1)} 秒`;
    const res = this.store.review(this.plotIndex, quality);
    this.done = true;
    this.feedback.setText(`${right ? '答对了！' : ''}（${why} · ${quality === 'hard' ? '有点模糊' : '记住了'}）${res.message}`);
    this.feedback.setColor(HEX(C.greenDark));
    gameContext.record('review', `plot ${this.plotIndex} ${quality}`);
    this.time.delayedCall(1200, () => this.leave(true));
  }

  private finish(quality: Quality, message: string): void {
    this.done = true;
    const res = this.store.review(this.plotIndex, quality);
    this.feedback.setText(`${message} ${res.message}`);
    this.feedback.setColor(HEX(C.petalDark));
    gameContext.record('review', `plot ${this.plotIndex} ${quality}`);
    // Stay on the question so the student can read the right answer, then go back.
    this.time.delayedCall(2600, () => this.leave(true));
  }

  private leave(back: boolean): void {
    gameContext.flushPlayTime();
    if (back) gameContext.backToFarm();
    else gameContext.backToFarm();
  }

  get currentQuestion(): Question {
    return this.question;
  }

  get feedbackText(): string {
    return this.feedback?.text ?? '';
  }
}
