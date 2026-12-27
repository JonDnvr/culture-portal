import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { captureSource } from './lib/campaign.js';
import './styles.css';
import './front.css';

captureSource(window.location.search);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
