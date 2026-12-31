import { describe, expect, it } from 'vitest'
import {
  imageThumbnailUrl,
  MAX_IMAGE_BYTES,
  MAX_SOURCE_BYTES,
  validateImage,
  validateSourceImage,
} from './images'

const makeFile = (type: string, size: number) => {
  const file = new File(['x'], 'foto.img', { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('lib/images', () => {
  it('valida formato y tamaño de la foto original (hasta 25 MB)', () => {
    expect(validateSourceImage(makeFile('image/jpeg', MAX_SOURCE_BYTES))).toBeNull()
    expect(validateSourceImage(makeFile('application/pdf', 100))).toBe('La foto debe ser JPG, PNG o WEBP')
    expect(validateSourceImage(makeFile('image/png', MAX_SOURCE_BYTES + 1))).toBe('La foto no puede superar los 25 MB')
  })

  it('valida formato y tamaño del recorte listo para subir (hasta 4 MB)', () => {
    expect(validateImage(makeFile('image/webp', MAX_IMAGE_BYTES))).toBeNull()
    expect(validateImage(makeFile('image/gif', 100))).toBe('La foto debe ser JPG, PNG o WEBP')
    expect(validateImage(makeFile('image/jpeg', MAX_IMAGE_BYTES + 1))).toBe('La foto no puede superar los 4 MB')
  })

  it('inserta transformación de miniatura solo en URLs de Cloudinary', () => {
    expect(imageThumbnailUrl('https://res.cloudinary.com/demo/image/upload/v1/p.jpg', 96)).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_fill,w_96,h_96,q_auto,f_auto/v1/p.jpg',
    )
    expect(imageThumbnailUrl('https://example.com/foto.jpg', 96)).toBe('https://example.com/foto.jpg')
  })
})
