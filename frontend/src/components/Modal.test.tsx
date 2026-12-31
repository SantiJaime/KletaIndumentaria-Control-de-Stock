import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Modal } from './Modal'

function StackedModalsHarness() {
  const [outerOpen, setOuterOpen] = useState(true)
  const [innerOpen, setInnerOpen] = useState(false)

  return (
    <div>
      <p data-testid="state">{`outer:${outerOpen},inner:${innerOpen}`}</p>
      <Modal open={outerOpen} onClose={() => setOuterOpen(false)} title="Modal exterior">
        <button type="button" onClick={() => setInnerOpen(true)}>
          Abrir interior
        </button>
        <Modal open={innerOpen} onClose={() => setInnerOpen(false)} title="Modal interior">
          <p>Contenido interior</p>
        </Modal>
      </Modal>
    </div>
  )
}

describe('Modal', () => {
  it('al presionar Escape con modales apilados cierra solo el de arriba', async () => {
    const user = userEvent.setup()
    render(<StackedModalsHarness />)

    await user.click(screen.getByRole('button', { name: 'Abrir interior' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(2)

    await user.keyboard('{Escape}')
    expect(screen.getByTestId('state').textContent).toBe('outer:true,inner:false')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)

    await user.keyboard('{Escape}')
    expect(screen.getByTestId('state').textContent).toBe('outer:false,inner:false')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('cierra al hacer click en el botón Cerrar', async () => {
    const user = userEvent.setup()
    render(<StackedModalsHarness />)

    await user.click(screen.getByRole('button', { name: 'Abrir interior' }))
    const closeButtons = screen.getAllByRole('button', { name: 'Cerrar' })
    await user.click(closeButtons[1])
    expect(screen.getByTestId('state').textContent).toBe('outer:true,inner:false')
  })
})
