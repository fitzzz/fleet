// Starts every part of the page. The theme itself is set in the page's head, before the first paint.
import { startCopyButtons } from './copy-buttons.mjs';
import { startEnsembleRace } from './ensemble-race.mjs';
import { startExamples } from './examples/examples.mjs';
import { startHeroStreams } from './hero/streams.mjs';
import { startHowItWorks } from './how-it-works.mjs';
import { startInstallDialog } from './install-dialog.mjs';
import { startInstallOptions } from './install-options.mjs';
import { startHeader } from './menu.mjs';
import { startThemeSwitch } from './theme.mjs';

startThemeSwitch();
startHeader();
startCopyButtons();
startInstallDialog();
startInstallOptions();
startHeroStreams();
startEnsembleRace();
startExamples();
startHowItWorks();
