import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { authGuard, roleGuard } from '../core/auth.guard';
import { TemplatePageDefinition } from '../models/template-page.model';
import { TEMPLATE_PAGES } from './template-pages';
import { ApplicationsPageComponent } from './applications/applications.component';
import { CandidateDetailsPageComponent } from './candidate-details/candidate-details.component';
import { CandidatesPageComponent } from './candidates/candidates.component';
import { CvAnalysisPageComponent } from './cv-analysis/cv-analysis.component';
import { DashboardPageComponent } from './dashboard/dashboard.component';
import { ForgotPasswordPageComponent } from './forgot-password/forgot-password.component';
import { IndexPageComponent } from './index/index.component';
import { JobDetailsPageComponent } from './job-details/job-details.component';
import { JobMatchingPageComponent } from './job-matching/job-matching.component';
import { JobsPageComponent } from './jobs/jobs.component';
import { LoginPageComponent } from './login/login.component';
import { MatchingReportPageComponent } from './matching-report/matching-report.component';
import { MyResumesPageComponent } from './my-resumes/my-resumes.component';
import { ProfilePageComponent } from './profile/profile.component';
import { RecommendationsPageComponent } from './recommendations/recommendations.component';
import { RecruiterDashboardPageComponent } from './recruiter-dashboard/recruiter-dashboard.component';
import { RecruiterJobsPageComponent } from './recruiter-jobs/recruiter-jobs.component';
import { RegisterPageComponent } from './register/register.component';
import { SettingsPageComponent } from './settings/settings.component';
import { SkillGapPageComponent } from './skill-gap/skill-gap.component';

function pageData(path: string): { templatePage: TemplatePageDefinition } {
  const page = TEMPLATE_PAGES.find(candidate => candidate.path === path);
  if (!page) {
    throw new Error(`Missing page definition for route "${path}".`);
  }
  return { templatePage: page };
}

const routes: Routes = [
  { path: '', redirectTo: 'index', pathMatch: 'full' },
  { path: 'index', component: IndexPageComponent, data: pageData('index') },
  { path: 'applications', component: ApplicationsPageComponent, canActivate: [roleGuard('candidate')], data: pageData('applications') },
  { path: 'candidate-details', component: CandidateDetailsPageComponent, canActivate: [roleGuard('recruiter')], data: pageData('candidate-details') },
  { path: 'candidate-details/:applicationId', component: CandidateDetailsPageComponent, canActivate: [roleGuard('recruiter')], data: pageData('candidate-details') },
  { path: 'candidates', component: CandidatesPageComponent, canActivate: [roleGuard('recruiter')], data: pageData('candidates') },
  { path: 'cv-analysis', component: CvAnalysisPageComponent, canActivate: [roleGuard('candidate')], data: pageData('cv-analysis') },
  { path: 'dashboard', component: DashboardPageComponent, canActivate: [roleGuard('candidate')], data: pageData('dashboard') },
  { path: 'forgot-password', component: ForgotPasswordPageComponent, data: pageData('forgot-password') },
  { path: 'job-details', redirectTo: 'jobs', pathMatch: 'full' },
  { path: 'job-details/:id', component: JobDetailsPageComponent, canActivate: [roleGuard('candidate')], data: pageData('job-details') },
  { path: 'job-matching', component: JobMatchingPageComponent, canActivate: [roleGuard('candidate')], data: pageData('job-matching') },
  { path: 'jobs', component: JobsPageComponent, canActivate: [roleGuard('candidate')], data: pageData('jobs') },
  { path: 'login', component: LoginPageComponent, data: pageData('login') },
  { path: 'matching-report/:matchId', component: MatchingReportPageComponent, canActivate: [roleGuard('candidate')], data: pageData('matching-report') },
  { path: 'my-resumes', component: MyResumesPageComponent, canActivate: [roleGuard('candidate')], data: pageData('my-resumes') },
  { path: 'profile', component: ProfilePageComponent, canActivate: [authGuard], data: pageData('profile') },
  { path: 'recommendations', component: RecommendationsPageComponent, canActivate: [roleGuard('candidate')], data: pageData('recommendations') },
  { path: 'recruiter-dashboard', component: RecruiterDashboardPageComponent, canActivate: [roleGuard('recruiter')], data: pageData('recruiter-dashboard') },
  { path: 'recruiter-jobs', component: RecruiterJobsPageComponent, canActivate: [roleGuard('recruiter')], data: pageData('recruiter-jobs') },
  { path: 'recruiter', canActivate: [roleGuard('recruiter')], children: [
    { path: 'dashboard', component: RecruiterDashboardPageComponent, data: pageData('recruiter-dashboard') }
  ] },
  { path: 'register', component: RegisterPageComponent, data: pageData('register') },
  { path: 'settings', component: SettingsPageComponent, canActivate: [authGuard], data: pageData('settings') },
  { path: 'skill-gap', component: SkillGapPageComponent, canActivate: [roleGuard('candidate')], data: pageData('skill-gap') },
  { path: '**', redirectTo: 'index' }
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class PagesRoutingModule {}
