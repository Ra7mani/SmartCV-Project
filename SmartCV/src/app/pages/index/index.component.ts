import { Component } from '@angular/core';
import { TemplatePageBase } from '../template-page/template-page-base';

@Component({
  selector: 'app-index',
  templateUrl: './index.component.html',
  standalone: false
})
export class IndexPageComponent extends TemplatePageBase {}
