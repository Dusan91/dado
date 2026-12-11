// Frozen local demo only; not protected completion or provider acceptance.
async () => {
  const settle = async () => {
    for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame)
  }
  await settle()
  const boxes = [...document.querySelectorAll('input[type=checkbox]')]
  const before = document.querySelector('progress')
  const beforeRatio = before ? before.value / before.max : null
  for (const box of boxes) {
    if (!box.checked && !box.disabled) {
      box.click()
      await settle()
    }
  }
  await settle()
  const progress = document.querySelector('progress')
  const combined = {
    happy: document.querySelector('.daily-heading .mascot-stage')?.dataset.mood === 'happy',
    confetti: Boolean(document.querySelector('.confetti')),
    goldStar: Boolean(document.querySelector('.daily-heading .mascot path[fill="#ffdb68"]')),
    percent100: Boolean(progress && progress.value / progress.max === 1),
    message: Boolean(document.querySelector('.celebration-message output')?.textContent),
  }
  return {
    scope: 'Frozen local demo adapter; not protected API completion',
    target: location.origin, completedAt: new Date().toISOString(),
    beforeRatio, checkboxCount: boxes.length, combined,
    results: [{ scenario: 'Frozen demo final completion combines all five signals',
      passed: boxes.length > 0 && beforeRatio < 1 && Object.values(combined).every(Boolean) }],
  }
}
