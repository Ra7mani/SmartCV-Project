import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ProfileService } from '../../core/profile.service';
import { TemplatePageBase } from '../template-page/template-page-base';

const PASSWORD_MIN = 8;

@Component({
  selector: 'app-settings',
  templateUrl: './settings.component.html',
  standalone: false
})
export class SettingsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly profileService = inject(ProfileService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  newPassword = '';
  confirmPassword = '';
  newEmail = '';
  savingPassword = false;
  savingEmail = false;
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';

  override ngOnInit(): void {
    super.ngOnInit();
    if (!this.profileService.profile()) {
      this.profileService.load().catch((error: unknown) => this.showToast('error', this.errorMessage(error)));
    }
  }

  get email(): string {
    return this.profileService.email();
  }

  get roleLabel(): string {
    const role = this.profileService.role();
    return role === 'recruiter' ? 'Recruiter' : role === 'candidate' ? 'Candidate' : '';
  }

  async changePassword(): Promise<void> {
    if (this.savingPassword) {
      return;
    }
    if (this.newPassword.length < PASSWORD_MIN) {
      this.showToast('error', `The password must be at least ${PASSWORD_MIN} characters.`);
      return;
    }
    if (this.newPassword !== this.confirmPassword) {
      this.showToast('error', 'Passwords do not match.');
      return;
    }
    this.savingPassword = true;
    try {
      await this.profileService.updatePassword(this.newPassword);
      this.newPassword = '';
      this.confirmPassword = '';
      this.showToast('success', 'Password updated');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.savingPassword = false;
    }
  }

  async changeEmail(): Promise<void> {
    const email = this.newEmail.trim();
    if (this.savingEmail) {
      return;
    }
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      this.showToast('error', 'Enter a valid email address.');
      return;
    }
    this.savingEmail = true;
    try {
      await this.profileService.updateEmail(email);
      this.newEmail = '';
      this.showToast('success', 'Confirm the link sent to your new address');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.savingEmail = false;
    }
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

  override ngOnDestroy(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    super.ngOnDestroy();
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message ? message : 'Something went wrong. Please try again.';
  }
}
