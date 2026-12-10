import { isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { TemplatePageBase } from '../template-page/template-page-base';

@Component({
  selector: 'app-forgot-password',
  templateUrl: './forgot-password.component.html',
  standalone: false
})
export class ForgotPasswordPageComponent extends TemplatePageBase {
  private readonly auth = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(AuthService) : null;

  email = '';
  errorMessage = '';
  successMessage = '';
  isLoading = false;

  async onResetPassword(): Promise<void> {
    this.errorMessage = '';
    this.successMessage = '';
    if (!this.auth) {
      this.errorMessage = 'Password reset is unavailable during server rendering.';
      return;
    }
    this.isLoading = true;

    try {
      const { error } = await this.auth.resetPassword(this.email);
      if (error) {
        this.errorMessage = error.message;
        return;
      }
      this.successMessage = 'The reset link has been sent to your email address.';
    } catch (error) {
      this.errorMessage = error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
    } finally {
      this.isLoading = false;
    }
  }
}
