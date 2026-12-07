import { createRoot } from 'react-dom/client';
import Application from './Application.tsx';
import { LimiteErreurPwa } from './composants/pwa/ComposantsPwa';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <LimiteErreurPwa>
    <Application />
  </LimiteErreurPwa>
);
