await import('/assets/i18n.js');
const { githubContentsUrl, isCommitSha, unpinnedRefCheck, validateBundleManifest } = await import('/assets/bundle-manifest.js');
const { validateBundlePatch } = await import('/assets/bundle-patch.js');
const { buildGitHubSubmissionUrl } = await import('/assets/github-submission.js');
const { loadRepositoryListings } = await import('/assets/plugin-detail.js');
const { pluginRouteFromId } = await import('/assets/plugin-route.js');
const { checkOutcomeMessage, evaluateRepository, findRegistryEntry, githubFailureMessage, parseGitHubRepository, parseGitHubTree, repositoryCheckerCopy } = await import('/assets/repository-checker.js');
(function () {
  'use strict';
  var REGISTRY_REPOSITORY = 'majiayu000/dsh-plugin-registry';
  var locale = window.HRI18N && window.HRI18N.locale === 'en-US' ? 'en-US' : 'zh-CN';
  var english = locale === 'en-US';
  var copy = repositoryCheckerCopy(locale);
  var message = document.getElementById('check-message');
  var listedPanel = document.getElementById('listed-panel');
  var submitLink = document.getElementById('github-submit');
  var reviewFields = document.getElementById('review-fields');
  var submissionActions = document.getElementById('submission-actions');
  var submissionHelp = document.getElementById('submission-help');
  var reviewSubmit = document.getElementById('review-submit');
  var checkedRepository = null;
  var checkedResult = null;
  var channel = null;
  var channelRequested = false;
  var turnstileToken = '';
  var turnstileWidgetId = null;
  var submissionFailure = '';
  var dynamicCopy = english ? {
    connecting: 'Connecting to the on-site review channel…', unavailable: 'On-site submission is unavailable right now. Use the GitHub link below; it carries your check results and summary.', ready: 'Complete the fields and verification, then submit without leaving this page.', submitting: 'Submitting to the review queue…', invalid: 'Complete the required fields and confirmations.', failed: 'The submission did not go through.', kept: 'Your check results and details are still on this page. Try again, or use the GitHub link below.', received: 'Review issue #{number} has been created and assigned to the maintainer. You will not be notified automatically, so open it and choose Subscribe to follow the review.', duplicate: 'This repository is already tracked in review issue #{number}.', submit: 'Submit for review', retry: 'Try again', openListing: 'Open the page for {id}'
  } : {
    connecting: '正在连接站内审核通道…', unavailable: '站内提交暂时不可用。请用下面的 GitHub 提交，预检结果和简介会自动带过去。', ready: '填写资料并完成人机验证后，即可留在本站提交。', submitting: '正在提交到审核队列…', invalid: '请填写必填资料并完成两项确认。', failed: '提交没有成功。', kept: '预检结果和你填的资料都还在本页，可以重试，或改用下面的 GitHub 提交。', received: '审核工单 #{number} 已创建并指派给维护者。系统不会另外通知你，请打开工单并点 Subscribe 关注进展。', duplicate: '这个仓库已在审核工单 #{number} 中跟进。', submit: '提交审核', retry: '重新提交', openListing: '查看 {id} 的详情页'
  };
  function setStep(active) {
    var order = ['check', 'details', 'submit', 'track'];
    var activeIndex = order.indexOf(active);
    document.querySelectorAll('#submission-stepper .step').forEach(function (step) {
      var index = order.indexOf(step.dataset.step);
      step.classList.toggle('done', index < activeIndex);
      step.classList.toggle('on', index === activeIndex);
    });
  }
  function disableSubmission() {
    checkedRepository = null; checkedResult = null; submissionFailure = ''; reviewFields.hidden = true; submissionActions.hidden = true; listedPanel.hidden = true;
    document.getElementById('submission-receipt').hidden = true; setStep('check');
  }
  function enableSubmission(repository, check) {
    checkedRepository = repository; checkedResult = check; reviewFields.hidden = false; submissionActions.hidden = false;
    updateSubmissionState();
    if (!channelRequested) configureSubmissionChannel();
    else if (channel && channel.enabled) loadTurnstile(channel.turnstileSiteKey);
  }
  function showListings(listings) {
    document.getElementById('listed-links').replaceChildren(...listings.map(function (listing) {
      var item = document.createElement('li');
      var link = document.createElement('a');
      link.href = pluginRouteFromId(listing.id);
      link.textContent = dynamicCopy.openListing.replace('{id}', listing.id);
      item.dataset.dyn = '';
      item.appendChild(link);
      return item;
    }));
    listedPanel.hidden = false;
  }
  document.getElementById('repo-input').addEventListener('input', disableSubmission);
  function setCheck(key, ok) {
    var row = document.querySelector('[data-check="' + key + '"]');
    row.classList.toggle('ok', ok === true);
    row.classList.toggle('fail', ok === false);
    row.querySelector('.check-ic').textContent = ok === null ? '—' : ok ? '✓' : '×';
    row.querySelector('.check-state').textContent = ok === null ? copy.notChecked : ok ? copy.passed : copy.failed;
  }
  function resetChecks() {
    document.querySelectorAll('.check-row').forEach(function (row) {
      row.classList.remove('ok', 'fail');
      row.querySelector('.check-ic').textContent = '—';
      row.querySelector('.check-state').textContent = copy.pending;
    });
  }
  function loadTurnstile(siteKey) {
    if (!siteKey || window.turnstile) { if (window.turnstile && checkedRepository) renderTurnstile(siteKey); return; }
    var script = document.createElement('script'); script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true; script.defer = true;
    script.onload = function () { if (checkedRepository) renderTurnstile(siteKey); }; document.head.appendChild(script);
  }
  function renderTurnstile(siteKey) {
    if (!window.turnstile || !siteKey || turnstileWidgetId !== null) return;
    document.getElementById('turnstile-shell').hidden = false;
    turnstileWidgetId = window.turnstile.render('#turnstile-widget', { sitekey: siteKey, action: 'plugin_submission', theme: 'light', callback: function (token) { turnstileToken = token; updateSubmissionState(); }, 'expired-callback': function () { turnstileToken = ''; updateSubmissionState(); }, 'error-callback': function () { turnstileToken = ''; updateSubmissionState(); } });
  }
  function resetTurnstile() {
    turnstileToken = '';
    if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
  }
  function detailsValid() {
    var summary = document.getElementById('summary-input').value.trim();
    return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(document.getElementById('submitter-input').value.trim().replace(/^@/, '')) && summary.length >= 20 && summary.length <= 300 && document.getElementById('ownership-confirmed').checked && document.getElementById('public-review-confirmed').checked;
  }
  function updateSubmissionState() {
    if (!checkedRepository) return;
    var valid = Boolean(channel && channel.enabled && turnstileToken && detailsValid());
    reviewSubmit.disabled = !valid; reviewSubmit.querySelector('span').textContent = submissionFailure ? dynamicCopy.retry : dynamicCopy.submit;
    submissionHelp.textContent = submissionFailure || (!channel ? dynamicCopy.connecting : channel.enabled ? dynamicCopy.ready : dynamicCopy.unavailable);
    submitLink.href = buildGitHubSubmissionUrl({ registryRepository: REGISTRY_REPOSITORY, repository: checkedRepository, check: checkedResult, summary: document.getElementById('summary-input').value.trim(), locale: locale });
    setStep(detailsValid() ? 'submit' : 'details');
  }
  /* Runs once a form is shown: every call spends a Functions invocation. */
  async function configureSubmissionChannel() {
    channelRequested = true;
    try {
      var response = await fetch('/api/submissions', { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error('channel unavailable');
      channel = await response.json();
      if (channel.enabled && checkedRepository) loadTurnstile(channel.turnstileSiteKey);
    } catch (_) { channel = { enabled: false, turnstileSiteKey: null }; channelRequested = false; }
    updateSubmissionState();
  }
  document.querySelectorAll('#review-fields input, #review-fields textarea').forEach(function (field) { field.addEventListener('input', updateSubmissionState); field.addEventListener('change', updateSubmissionState); });
  document.getElementById('summary-input').addEventListener('input', function () { document.getElementById('summary-count').textContent = String(this.value.length); });
  reviewSubmit.addEventListener('click', async function () {
    if (!detailsValid() || !turnstileToken || !checkedRepository) { submissionHelp.textContent = dynamicCopy.invalid; return; }
    submissionFailure = ''; reviewSubmit.disabled = true; reviewSubmit.querySelector('span').textContent = dynamicCopy.submitting; submissionHelp.textContent = dynamicCopy.submitting;
    try {
      var response = await fetch('/api/submissions', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ repository: checkedRepository, submitter: document.getElementById('submitter-input').value, summary: document.getElementById('summary-input').value, notes: document.getElementById('notes-input').value, website: document.getElementById('website-input').value, ownershipConfirmed: document.getElementById('ownership-confirmed').checked, publicReviewConfirmed: document.getElementById('public-review-confirmed').checked, turnstileToken: turnstileToken }) });
      var result = await response.json().catch(function () { return {}; });
      if (!response.ok || !result.ok) throw new Error((english ? result.errorEn : result.error) || dynamicCopy.failed);
      setStep('track'); reviewFields.hidden = true; submissionActions.hidden = true;
      var receipt = document.getElementById('submission-receipt'); receipt.hidden = false;
      document.getElementById('receipt-copy').textContent = (result.duplicate ? dynamicCopy.duplicate : dynamicCopy.received).replace('{number}', result.issueNumber);
      document.getElementById('receipt-link').href = result.issueUrl; receipt.focus({ preventScroll: true }); receipt.scrollIntoView({ block: 'nearest' });
      checkedRepository = null; resetTurnstile();
    } catch (error) {
      /* Resetting the widget verifies again and calls back within a second, so the message has to outlast that. */
      submissionFailure = (error instanceof TypeError ? dynamicCopy.failed : error.message) + ' ' + dynamicCopy.kept;
      resetTurnstile(); updateSubmissionState();
    }
  });
  async function fetchGitHub(url, accept) {
    var response = await fetch(url, { headers: { accept: accept || 'application/vnd.github+json' } });
    if (response.ok || response.status === 404) return response;
    var error = new Error('GitHub request failed'); error.status = response.status; throw error;
  }
  async function inspectRepository(repo) {
    var encodedRepo = repo.split('/').map(encodeURIComponent).join('/');
    var repoResponse = await fetchGitHub('https://api.github.com/repos/' + encodedRepo);
    if (!repoResponse.ok) { var repoError = new Error('repository missing'); repoError.status = repoResponse.status; throw repoError; }
    var data = await repoResponse.json();
    var sha = null;
    if (typeof data.default_branch === 'string' && data.default_branch) {
      var branchResponse = await fetchGitHub('https://api.github.com/repos/' + encodedRepo + '/branches/' + encodeURIComponent(data.default_branch));
      if (branchResponse.ok) {
        var branchData = await branchResponse.json();
        sha = branchData && branchData.commit ? branchData.commit.sha : null;
      }
    }
    if (!isCommitSha(sha)) return { repository: data, bundleCheck: unpinnedRefCheck(), patchCheck: unpinnedRefCheck() };
    var raw = 'application/vnd.github.raw+json';
    var bundleCheck = { valid: false, reason_code: 'package_missing' };
    var patchCheck = null;
    var packageResponse = await fetchGitHub(githubContentsUrl(repo, 'package.json', sha), raw);
    if (packageResponse.ok) bundleCheck = validateBundleManifest(await packageResponse.text());
    if (bundleCheck.valid) {
      for (var patchPath of bundleCheck.patch) {
        var patchResponse = await fetchGitHub(githubContentsUrl(repo, patchPath, sha), raw);
        patchCheck = { ...(patchResponse.ok ? validateBundlePatch(await patchResponse.text()) : { valid: false, reason_code: 'patch_file_missing' }), path: patchPath };
        if (!patchCheck.valid) break;
      }
    }
    return { repository: data, bundleCheck: bundleCheck, patchCheck: patchCheck };
  }
  /* Resolves to null when the lookup failed: unknown must not read as "not listed". */
  function lookUpListings(repo) {
    return loadRepositoryListings(repo).catch(function () { return null; });
  }
  document.getElementById('repo-checker-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    var form = this;
    var input = document.getElementById('repo-input');
    var button = document.getElementById('check-button');
    var results = document.getElementById('check-results');
    var repo = parseGitHubRepository(input.value);
    if (!repo) {
      var treeRepository = parseGitHubTree(input.value);
      disableSubmission();
      results.hidden = true;
      input.setAttribute('aria-invalid', 'true');
      message.textContent = treeRepository ? copy.treeInput.replace('{repository}', treeRepository) : copy.invalidInput;
      input.focus();
      if (treeRepository) {
        var treeInput = input.value;
        var treeListings = await lookUpListings(treeRepository);
        if (treeListings && treeListings.length && input.value === treeInput) showListings(treeListings);
      }
      return;
    }
    input.removeAttribute('aria-invalid');
    disableSubmission();
    button.disabled = true; button.textContent = copy.checking; results.hidden = false; message.textContent = '';
    form.setAttribute('aria-busy', 'true');
    resetChecks();
    var listingLookup = lookUpListings(repo);
    var listings = null;
    try {
      var inspection = await inspectRepository(repo);
      var checkKeys = { repository_public: 'repo', discovery_topic: 'topic', bundle_manifest: 'bundle', bundle_patch: 'patch', repository_status: 'status' };
      evaluateRepository(inspection).signals.forEach(function (item) { setCheck(checkKeys[item.signal_type], item.signal.passed); });
      listings = await listingLookup;
      if (parseGitHubRepository(input.value) !== repo) { results.hidden = true; return; }
      /* A renamed repository keeps answering to its old address; the registry may use either name. */
      var currentName = inspection.repository.full_name;
      if (listings && !listings.length && currentName && currentName.toLowerCase() !== repo.toLowerCase()) listings = await lookUpListings(currentName);
      var registryEntry = listings && (findRegistryEntry({ plugins: listings }, repo) || listings[0]) || null;
      var check = evaluateRepository({ ...inspection, registryEntry: registryEntry, listingKnown: Boolean(listings) });
      message.textContent = checkOutcomeMessage(check, locale);
      if (check.listing.listed) showListings(listings);
      else enableSubmission(repo, check);
    } catch (error) {
      results.hidden = true;
      message.textContent = githubFailureMessage(error.status, locale);
      listings = await listingLookup;
      if (listings && listings.length) showListings(listings);
    }
    finally { button.disabled = false; button.textContent = copy.checkAgain; form.removeAttribute('aria-busy'); }
  });
  /* Submitting before this script is ready reloads the page with ?repo=, so pick the check up from there. */
  var requestedRepository = new URLSearchParams(location.search).get('repo');
  if (requestedRepository) {
    document.getElementById('repo-input').value = requestedRepository;
    document.getElementById('repo-checker-form').requestSubmit();
  }
})();
