export interface AnswerInputRequest {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  inputMode?: 'text' | 'decimal' | 'numeric';
  onChange(value: string): void;
  onSubmit(value: string): void;
  onCancel?(): void;
}

type Listener = () => void;

class AnswerInputController {
  private current: AnswerInputRequest | null = null;
  private listeners = new Set<Listener>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): AnswerInputRequest | null => this.current;

  open(request: AnswerInputRequest): void {
    this.current = request;
    this.emit();
  }

  update(value: string): void {
    if (!this.current) return;
    this.current = { ...this.current, value };
    this.emit();
  }

  close(id?: string): void {
    if (id && this.current?.id !== id) return;
    this.current = null;
    this.emit();
  }

  submit(): void {
    const request = this.current;
    if (!request) return;
    request.onSubmit(request.value);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const answerInput = new AnswerInputController();
