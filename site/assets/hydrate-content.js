import { applySiteContent } from './content.js';
import { readPublishedContent } from './service.js';

const content = await readPublishedContent();
if (content !== null) applySiteContent(document, content);
