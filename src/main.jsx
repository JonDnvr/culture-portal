import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { captureSource } from './lib/campaign.js';
import { captureInvite } from './lib/invited.js';
import './styles.css';
import './front.css';

captureSource(window.location.search);
captureInvite(document.referrer, window.location.origin);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
