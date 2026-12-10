import { isPlatformBrowser } from '@angular/common';
import { Component, inject, OnInit, PLATFORM_ID } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Resume, ResumeService } from '../../core/resume.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';

@Component({
  selector: 'app-my-resumes',
  templateUrl: './my-resumes.component.html',
  standalone: false
})
export class MyResumesPageComponent extends TemplatePageBase implements OnInit {
  private readonly resumeService = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(ResumeService) : null;
  private readonly sanitizer = inject(DomSanitizer);
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  readonly skeletonRows = [0, 1, 2];
  resumes: Resume[] = [];
  loading = true;
  uploading = false;
  uploadingFileName = '';
  isDragOver = false;
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';
  activeResume: Resume | null = null;
  previewUrl: SafeResourceUrl | null = null;
  previewLoading = false;
  previewError = '';
  deleteTarget: Resume | null = null;

  override ngOnInit(): void {
    super.ngOnInit();
    void this.reloadResumes().then(error => {
      if (error) {
        this.showToast('error', error);
      }
    });
  }

  override ngOnDestroy(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    super.ngOnDestroy();
  }

  get defaultResume(): Resume | null {
    return this.resumes.find(resume => resume.is_default) ?? null;
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = true;
  }

  onDragLeave(): void {
    this.isDragOver = false;
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = false;
    const files = event.dataTransfer?.files;
    if (files?.length) {
      void this.uploadFiles(Array.from(files));
    }
  }

  onFilesSelected(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';
    if (files.length) {
      void this.uploadFiles(files);
    }
  }

  async uploadFiles(files: File[]): Promise<void> {
    if (!this.resumeService || this.uploading || files.length === 0) {
      return;
    }

    this.uploading = true;
    const errors: string[] = [];
    let uploadedCount = 0;

    for (const file of files) {
      this.uploadingFileName = file.name;
      try {
        await this.resumeService.upload(file);
        uploadedCount += 1;
      } catch (error) {
        errors.push(`${file.name}: ${this.errorMessage(error)}`);
      }
    }

    this.uploading = false;
    this.uploadingFileName = '';
    const reloadError = await this.reloadResumes();
    if (reloadError) {
      errors.push(`Unable to reload resumes: ${reloadError}`);
    }

    if (errors.length) {
      if (uploadedCount) {
        errors.unshift(`${uploadedCount} resume(s) uploaded.`);
      }
      this.showToast('error', errors.join(' '));
    } else {
      this.showToast('success', uploadedCount === 1 ? 'Resume uploaded successfully.' : `${uploadedCount} resumes uploaded successfully.`);
    }
  }

  async setDefault(resume: Resume): Promise<void> {
    if (!this.resumeService) {
      return;
    }
    try {
      await this.resumeService.setDefault(resume.id);
      const error = await this.reloadResumes();
      if (error) {
        this.showToast('error', error);
        return;
      }
      this.showToast('success', `${resume.title} is now your default resume.`);
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  async openPreview(resume: Resume): Promise<void> {
    this.activeResume = resume;
    this.previewUrl = null;
    this.previewError = '';
    this.previewLoading = resume.mime_type === 'application/pdf';

    if (!this.previewLoading) {
      return;
    }
    if (!this.resumeService) {
      this.previewLoading = false;
      return;
    }

    try {
      const url = await this.resumeService.signedUrl(resume);
      if (this.activeResume?.id === resume.id) {
        this.previewUrl = this.sanitizer.bypassSecurityTrustResourceUrl(url);
      }
    } catch (error) {
      this.previewError = this.errorMessage(error);
      this.showToast('error', this.previewError);
    } finally {
      if (this.activeResume?.id === resume.id) {
        this.previewLoading = false;
      }
    }
  }

  async download(resume: Resume): Promise<void> {
    if (!this.resumeService) {
      return;
    }
    try {
      const url = await this.resumeService.signedUrl(resume, true);
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  async deleteSelected(): Promise<void> {
    const resume = this.deleteTarget;
    if (!resume || !this.resumeService) {
      return;
    }

    try {
      await this.resumeService.remove(resume);
      this.deleteTarget = null;
      const error = await this.reloadResumes();
      if (error) {
        this.showToast('error', error);
        return;
      }
      this.showToast('success', `${resume.title} has been deleted.`);
    } catch (error) {
      const reloadError = await this.reloadResumes();
      this.showToast('error', reloadError
        ? `${this.errorMessage(error)} Unable to reload resumes: ${reloadError}`
        : this.errorMessage(error));
    }
  }

  formatDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ''
      : new Intl.DateTimeFormat('en-US', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  }

  formatSize(sizeBytes: number): string {
    if (sizeBytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(sizeBytes / 1024))} Ko`;
    }
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} Mo`;
  }

  statusLabel(status: Resume['status']): string {
    const labels: Record<Resume['status'], string> = {
      uploaded: 'Uploaded',
      analyzing: 'Analyzing',
      analyzed: 'Analyzed',
      failed: 'Failed',
    };
    return labels[status];
  }

  statusClass(status: Resume['status']): string {
    const classes: Record<Resume['status'], string> = {
      uploaded: 'badge-info',
      analyzing: 'badge-primary',
      analyzed: 'badge-success',
      failed: 'badge-danger',
    };
    return classes[status];
  }

  showToast(type: 'success' | 'error', message: string): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    this.toastType = type;
    this.toastMessage = message;
    this.toastTimeout = setTimeout(() => {
      this.toastMessage = '';
      this.toastTimeout = null;
    }, 5000);
  }

  dismissToast(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
      this.toastTimeout = null;
    }
    this.toastMessage = '';
  }

  private async reloadResumes(): Promise<string | null> {
    if (!this.resumeService) {
      return 'The resume service is unavailable.';
    }

    this.loading = true;
    try {
      this.resumes = await this.resumeService.list();
      setTimeout(() => this.icons.render());
      return null;
    } catch (error) {
      return this.errorMessage(error);
    } finally {
      this.loading = false;
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }
}
