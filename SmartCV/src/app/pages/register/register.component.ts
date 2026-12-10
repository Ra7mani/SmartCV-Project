import { isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService, type Role } from '../../core/auth.service';
import { TemplatePageBase } from '../template-page/template-page-base';

@Component({
  selector: 'app-register',
  templateUrl: './register.component.html',
  standalone: false
})
export class RegisterPageComponent extends TemplatePageBase {
  private readonly auth = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(AuthService) : null;
  private readonly router = inject(Router);

  firstName = '';
  lastName = '';
  email = '';
  password = '';
  role: Role = 'candidate';
  errorMessage = '';
  successMessage = '';
  isLoading = false;

  async onRegister(): Promise<void> {
    this.errorMessage = '';
    this.successMessage = '';
    if (!this.auth) {
      this.errorMessage = 'Sign-up is unavailable during server rendering.';
      return;
    }
    this.isLoading = true;

    try {
      const fullName = `${this.firstName} ${this.lastName}`.trim();
      const { data, error } = await this.auth.signUp(this.email, this.password, fullName, this.role);
      if (error) {
        this.errorMessage = error.message;
        return;
      }

      if (!data.session) {
        this.successMessage = 'Check your email to confirm your account';
        return;
      }

      await this.router.navigateByUrl(this.role === 'recruiter' ? '/recruiter/dashboard' : '/dashboard');
    } catch (error) {
      this.errorMessage = error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
    } finally {
      this.isLoading = false;
    }
  }
}
