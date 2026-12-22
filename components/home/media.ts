/** Where `pnpm run home:media` puts each card's picture and film */
export const toolMedia = (media: string, still?: boolean) => ({
  poster: {
    light: `/home/light/${media}.webp`,
    dark: `/home/dark/${media}.webp`,
  },
  film: still
    ? undefined
    : { light: `/home/light/${media}.mp4`, dark: `/home/dark/${media}.mp4` },
})

export const movieMedia = (media: string) => ({
  poster: `/home/movies/${media}.webp`,
  film: `/home/movies/${media}.mp4`,
})
