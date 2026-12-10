import { DOCUMENT } from '@angular/common';
import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, Input, OnDestroy, Output, inject } from '@angular/core';

const CLOSE_ANIMATION_MS = 200;

/**
 * Modale réutilisable : affiche `.modal-backdrop` avec la classe `is-open`
 * (apparition animée) et ne pose jamais l'attribut `hidden`.
 * Usage : <app-modal [open]="flag" (close)="flag = false"> <form class="modal">…</form> </app-modal>
 */
@Component({
  selector: 'app-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="modal-backdrop" data-managed *ngIf="rendered" [class.is-open]="visible" (click)="onBackdropClick($event)">
      <ng-content></ng-content>
    </div>`
})
export class ModalComponent implements OnDestroy {
  private readonly document = inject(DOCUMENT);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isOpen = false;

  @Output() readonly close = new EventEmitter<void>();

  rendered = false;
  visible = false;

  @Input() set open(value: boolean) {
    const next = !!value;
    if (next === this.isOpen) {
      return;
    }
    this.isOpen = next;
    this.clearTimer();
    if (next) {
      this.rendered = true;
      this.document.body.style.overflow = 'hidden';
      this.timer = setTimeout(() => { this.visible = true; this.timer = null; }, 0);
    } else {
      this.visible = false;
      this.timer = setTimeout(() => {
        this.rendered = false;
        this.document.body.style.overflow = '';
        this.timer = null;
      }, CLOSE_ANIMATION_MS);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isOpen) {
      this.close.emit();
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close.emit();
    }
  }

  ngOnDestroy(): void {
    this.clearTimer();
    if (this.isOpen) {
      this.document.body.style.overflow = '';
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
