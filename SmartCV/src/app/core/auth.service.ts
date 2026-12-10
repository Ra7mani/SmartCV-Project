import { Injectable, inject, signal } from '@angular/core';
import { Session } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';

export type Role = 'candidate' | 'recruiter';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private sb = inject(SupabaseService).client;
  readonly session = signal<Session | null>(null);
  readonly role = signal<Role | null>(null);
  readonly fullName = signal<string | null>(null);
  readonly companyName = signal<string | null>(null);

  constructor() {
    void this.sb.auth.getSession()
      .then(({ data, error }) => {
        if (error) {
          throw error;
        }
        return this.setSession(data.session);
      })
      .catch((error: unknown) => console.error('Unable to restore the authentication session.', error));

    this.sb.auth.onAuthStateChange((_event, session) => {
      const previousUserId = this.session()?.user.id;
      this.session.set(session);
      if (!session) {
        this.role.set(null);
        this.fullName.set(null);
        this.companyName.set(null);
        return;
      }
      if (previousUserId !== session.user.id) {
        this.role.set(null);
        this.fullName.set(null);
        this.companyName.set(null);
      }

      void Promise.resolve()
        .then(() => this.loadProfile(session))
        .catch((error: unknown) => console.error('Unable to load the user profile.', error));
    });
  }

  private async setSession(session: Session | null): Promise<void> {
    this.session.set(session);
    if (!session) {
      this.role.set(null);
      this.fullName.set(null);
      return;
    }

    await this.loadProfile(session);
  }

  private async loadProfile(session: Session): Promise<void> {
    const { data, error } = await this.sb
      .from('profiles')
      .select('role, full_name, company_name')
      .eq('id', session.user.id)
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (this.session()?.user.id !== session.user.id) {
      return;
    }

    this.role.set(data?.role === 'recruiter' ? 'recruiter' : 'candidate');
    this.fullName.set(typeof data?.full_name === 'string' ? data.full_name.trim() || null : null);
    this.companyName.set(typeof data?.company_name === 'string' ? data.company_name.trim() || null : null);
  }

  /** Met à jour le nom et l'entreprise affichés (topbar) après une modification du profil. */
  updateDisplayedProfile(fullName: string | null, companyName: string | null): void {
    this.fullName.set(fullName?.trim() || null);
    this.companyName.set(companyName?.trim() || null);
  }

  signUp(email: string, password: string, fullName: string, role: Role) {
    return this.sb.auth.signUp({ email, password, options: { data: { full_name: fullName, role } } });
  }
  signIn(email: string, password: string) {
    return this.sb.auth.signInWithPassword({ email, password });
  }
  resetPassword(email: string) {
    return this.sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/reset-password` });
  }
  signOut() { return this.sb.auth.signOut(); }
}
