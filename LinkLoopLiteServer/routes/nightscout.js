const express = require('express');
const auth = require('../middleware/auth');
const User = require('../models/User');
const { checkGlucoseAlert } = require('../jobs/alertChecker');
const { encryptCredential } = require('../services/credentialVault');
const {
  normalizeNightscoutUrl,
  fetchNightscoutStatus,
  syncNightscoutForUser,
} = require('../jobs/nightscoutClient');

const router = express.Router();

// ─── Connect ─────────────────────────────────────────────────────────────────
// @route   POST /api/nightscout/connect
// @desc    Save Nightscout URL + optional API secret, verify the site is reachable
router.post('/connect', auth, async (req, res) => {
  try {
    const { url, apiSecret, allowInsecureHttp } = req.body;
    if (!url) return res.status(400).json({ message: 'Nightscout URL is required' });

    // HTTPS by default (audit P2-11); plain http needs the explicit opt-in,
    // which is stored on the user's Nightscout config and honoured by both
    // the manual sync and the background sync job from then on.
    const allowHttp = allowInsecureHttp === true;
    const nsUrl = normalizeNightscoutUrl(url, { allowInsecureHttp: allowHttp });
    if (!nsUrl) {
      return res.status(400).json({ message: 'Invalid Nightscout URL' });
    }

    // Verify the site is reachable by hitting the status endpoint
    try {
      const data = await fetchNightscoutStatus(nsUrl, apiSecret);
      if (!data || !data.status) {
        return res.status(400).json({ message: 'Site responded but does not look like a Nightscout instance' });
      }
    } catch (err) {
      const status = err.response?.status;
      if (status === 401) {
        return res.status(401).json({ message: 'Nightscout returned 401 — check your API secret' });
      }
      return res.status(400).json({ message: 'Could not reach Nightscout site. Check the URL and try again.' });
    }

    // Save to user
    await User.findByIdAndUpdate(req.user.userId, {
      'nightscout.url': nsUrl,
      'nightscout.apiSecret': apiSecret ? encryptCredential(apiSecret) : null,
      'nightscout.connected': true,
      'nightscout.allowInsecureHttp': allowHttp,
    });

    res.json({ message: 'Nightscout connected', url: nsUrl });
  } catch (err) {
    console.error('Nightscout connect error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── Status ──────────────────────────────────────────────────────────────────
// @route   GET /api/nightscout/status
router.get('/status', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('nightscout');
    if (!user?.nightscout?.connected) {
      return res.json({ connected: false });
    }
    res.json({
      connected: true,
      url: user.nightscout.url,
      lastSync: user.nightscout.lastSync,
    });
  } catch (err) {
    console.error('Nightscout status error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── Sync ────────────────────────────────────────────────────────────────────
// @route   POST /api/nightscout/sync
// @desc    Fetch latest CGM entries from the user's Nightscout and save as GlucoseReadings
router.post('/sync', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('nightscout');
    if (!user?.nightscout?.connected || !user.nightscout.url) {
      return res.status(400).json({ message: 'Nightscout is not connected' });
    }

    // Fetch, validate, dedupe and store via the shared client — the same
    // code the background Nightscout sync job runs (jobs/nightscoutClient.js)
    const result = await syncNightscoutForUser(user);

    if (result.entriesCount === 0) {
      return res.json({ message: 'No new readings', synced: 0 });
    }

    if (result.synced > 0) {
      // Auto-check alerts for the latest synced reading
      checkGlucoseAlert(req.user.userId, result.latest.value).catch(err =>
        console.error('[Nightscout] Alert check failed:', err.message));
    }

    res.json({ message: `Synced ${result.synced} readings`, synced: result.synced, latestValue: result.latestValue });
  } catch (err) {
    console.error('Nightscout sync error:', err);
    if (err.code === 'INVALID_NIGHTSCOUT_URL') {
      return res.status(400).json({ message: 'Invalid Nightscout URL' });
    }
    if (err.response?.status === 401) {
      return res.status(401).json({ message: 'Nightscout returned 401 — your API secret may have changed' });
    }
    res.status(500).json({ message: 'Could not sync from Nightscout' });
  }
});

// ─── Disconnect ──────────────────────────────────────────────────────────────
// @route   DELETE /api/nightscout/disconnect
router.delete('/disconnect', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.userId, {
      'nightscout.url': null,
      'nightscout.apiSecret': null,
      'nightscout.connected': false,
      'nightscout.lastSync': null,
      'nightscout.allowInsecureHttp': false,
    });
    res.json({ message: 'Nightscout disconnected' });
  } catch (err) {
    console.error('Nightscout disconnect error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
