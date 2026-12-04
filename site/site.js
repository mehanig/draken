'use strict';

// Past tasks behind the example workflow's steps, quoted as Draken saved them.
const examples = {
  T1: {
    role: '0.15.4 release',
    quote: 'Change the version and release copy in package metadata, documentation, site content, and a related test.',
    qualification: 'Draken noted: real-model evaluation remained outstanding at the final report.',
  },
  T2: {
    role: '0.9.2 release',
    quote: 'Merge the release change, update the local checkout, create a release tag, and push it.',
    qualification: 'Draken noted: the records end while the release run is in progress and do not establish its final outcome.',
  },
  T3: {
    role: '0.9.3 release',
    quote: 'Install a fresh production-only package and verify its version and selected contents.',
    qualification: 'Draken noted: a workflow watch request is not evidence that the workflow finished.',
  },
  T4: {
    role: '0.15.5 release',
    quote: 'Complete the Draken v0.15.5 release, verify release CI and npm publication, then restart the local server.',
    qualification: 'Draken noted: deployment output reports preserved data and a backup, but no independent backup-restore test is supplied.',
  },
};

for (const button of document.querySelectorAll('[data-source]')) {
  button.addEventListener('click', () => {
    const id = button.dataset.source;
    const source = examples[id];
    if (!source) return;
    document.getElementById('source-id').textContent = id;
    document.getElementById('source-role').textContent = source.role;
    document.getElementById('source-quote').textContent = source.quote;
    document.getElementById('source-qualification').textContent = source.qualification;
    for (const reference of document.querySelectorAll('[data-source]')) {
      reference.setAttribute('aria-pressed', String(reference === button));
    }
  });
}
