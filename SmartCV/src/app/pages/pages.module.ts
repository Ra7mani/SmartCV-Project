import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { APP_ICONS } from '../shared/icons/app-icons';
import { ModalComponent } from '../shared/components/modal.component';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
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
import { PagesRoutingModule } from './pages-routing.module';
import { ProfilePageComponent } from './profile/profile.component';
import { RecommendationsPageComponent } from './recommendations/recommendations.component';
import { RecruiterDashboardPageComponent } from './recruiter-dashboard/recruiter-dashboard.component';
import { RecruiterJobsPageComponent } from './recruiter-jobs/recruiter-jobs.component';
import { RegisterPageComponent } from './register/register.component';
import { SettingsPageComponent } from './settings/settings.component';
import { SkillGapPageComponent } from './skill-gap/skill-gap.component';

@NgModule({
  declarations: [
    ApplicationsPageComponent,
    CandidateDetailsPageComponent,
    CandidatesPageComponent,
    CvAnalysisPageComponent,
    DashboardPageComponent,
    ForgotPasswordPageComponent,
    IndexPageComponent,
    JobDetailsPageComponent,
    JobMatchingPageComponent,
    JobsPageComponent,
    LoginPageComponent,
    MatchingReportPageComponent,
    MyResumesPageComponent,
    ProfilePageComponent,
    RecommendationsPageComponent,
    RecruiterDashboardPageComponent,
    RecruiterJobsPageComponent,
    RegisterPageComponent,
    SettingsPageComponent,
    SkillGapPageComponent
  ],
  imports: [CommonModule, FormsModule, PagesRoutingModule, ModalComponent, LucideAngularModule.pick(APP_ICONS)]
})
export class PagesModule {}
