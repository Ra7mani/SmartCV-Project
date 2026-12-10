import { isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID } from '@angular/core';
import { Router } from '@angular/router';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';
import { TemplatePageBase } from '../template-page/template-page-base';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  standalone: false
})
export class LoginPageComponent extends TemplatePageBase {
  private readonly auth = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(AuthService) : null;
  private readonly router = inject(Router);
  private readonly supabaseService = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(SupabaseService) : null;

  email = '';
  password = '';
  errorMessage = '';
  isLoading = false;

  async onLogin(): Promise<void> {
    this.errorMessage = '';
    if (!this.auth || !this.supabaseService) {
      this.errorMessage = 'Sign-in is unavailable during server rendering.';
      return;
    }
    this.isLoading = true;

    try {
      const { data, error } = await this.auth.signIn(this.email, this.password);
      if (error) {
        this.errorMessage = error.message;
        return;
      }

      const userId = data.user?.id ?? data.session?.user.id;
      if (!userId) {
        this.errorMessage = 'The sign-in session could not be found.';
        return;
      }

      const { data: profile, error: profileError } = await this.supabaseService.client
        .from('profiles')
        .select('role')
        .eq('id', userId)
        .maybeSingle();
      if (profileError) {
        this.errorMessage = profileError.message;
        return;
      }

      await this.router.navigateByUrl(profile?.role === 'recruiter' ? '/recruiter/dashboard' : '/dashboard');
    } catch (error) {
      this.errorMessage = error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
    } finally {
      this.isLoading = false;
    }
  }
}
