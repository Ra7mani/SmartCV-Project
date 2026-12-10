import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, Injector, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { ProfileService } from './core/profile.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  standalone: false,
  styleUrl: './app.component.css'
})
export class AppComponent implements OnInit {
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly injector = inject(Injector);
  title = 'SmartCV';

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const profileService = this.injector.get(ProfileService); // navigateur uniquement (Supabase)
    if (!profileService.profile()) {
      profileService.load().catch((error: unknown) => console.error('Unable to load the profile.', error));
    }
    // Applique le thème enregistré (clair / sombre / système) dès le démarrage.
    const apply = (): void => {
      let choice: string | null = null;
      try {
        choice = localStorage.getItem('smartcv-theme');
      } catch {
        // Stockage indisponible.
      }
      const dark = choice === 'dark'
        || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      this.document.documentElement.dataset['theme'] = dark ? 'dark' : 'light';
    };
    apply();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  }
}
