import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SupabaseService } from './supabase.service';
import type { Role } from './auth.service';

async function currentRole(): Promise<Role | null> {
  const sb = inject(SupabaseService).client;
  const { data: sessionData, error: sessionError } = await sb.auth.getSession();
  if (sessionError) {
    throw sessionError;
  }
  if (!sessionData.session) {
    return null;
  }

  const { data: profile, error: profileError } = await sb
    .from('profiles')
    .select('role')
    .eq('id', sessionData.session.user.id)
    .maybeSingle();
  if (profileError) {
    throw profileError;
  }

  return profile?.role === 'recruiter' ? 'recruiter' : 'candidate';
}

export const authGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await currentRole()) ? true : router.parseUrl('/login');
};

export const roleGuard = (role: Role): CanActivateFn => async () => {
  const router = inject(Router);
  const currentUserRole = await currentRole();
  if (!currentUserRole) {
    return router.parseUrl('/login');
  }
  return currentUserRole === role
    ? true
    : router.parseUrl(currentUserRole === 'recruiter' ? '/recruiter/dashboard' : '/dashboard');
};
