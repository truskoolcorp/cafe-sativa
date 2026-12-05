import SiteContentPanel from '../SiteContentPanel'
import styles from '../dashboard.module.css'

export default function WebsitePage() {
  return <main className={`${styles.dashboard} ${styles.websiteDesk}`}>
    <SiteContentPanel standalone />
  </main>
}
